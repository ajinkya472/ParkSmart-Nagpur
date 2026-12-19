
const ENTRY_RADIUS = 120;
const EXIT_RADIUS = 150;

let parkingZones = [];
let activeSessionId = null;
let insideZoneId = null;
let dismissedEntryZoneId = null;
let dismissedExit = false;
let processingParking = false;

let watchId = null;
let userMarker = null;
let parkingMarkers = [];

// ==================================
// 1. INITIALIZE MAP
// ==================================

const map = L.map("map").setView(
    [21.1458, 79.0882],
    13
);

L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        attribution: "&copy; OpenStreetMap contributors"
    }
).addTo(map);


// ==================================
// 2. GPS STATUS
// ==================================

function showGPSStatus(message, type = "") {

    const status = document.getElementById("gpsStatus");

    status.textContent = message;
    status.className = "gps-status";

    if (type) {
        status.classList.add(type);
    }
}


// ==================================
// 3. FETCH DATA FROM FLASK
// ==================================

async function loadZones() {

    try {

        const response = await fetch("/api/zones");

        if (!response.ok) {
            throw new Error("Could not load parking zones");
        }

        parkingZones = await response.json();

        refreshDashboard();

    } catch (error) {

        console.error(error);

        showGPSStatus(
            "Unable to connect to parking database.",
            "warning"
        );
    }
}


// ==================================
// 4. UPDATE DASHBOARD
// ==================================

function updateStats() {

    const total = parkingZones.reduce(
        (sum, zone) => sum + zone.capacity, 0
    );

    const available = parkingZones.reduce(
        (sum, zone) => sum + zone.available, 0
    );

    document.getElementById("total").textContent = total;

    document.getElementById("available").textContent =
        available;

    document.getElementById("occupied").textContent =
        total - available;
}


// ==================================
// 5. DISPLAY MAP MARKERS
// ==================================

function drawParkingMarkers() {

    parkingMarkers.forEach(marker => {
        map.removeLayer(marker);
    });

    parkingMarkers = [];

    parkingZones.forEach(zone => {

        const color = zone.available > 0 ? "green" : "red";

        const marker = L.circleMarker(
            [zone.lat, zone.lng],
            {
                radius: 11,
                color: color,
                fillColor: color,
                fillOpacity: 0.85,
                weight: 2
            }
        ).addTo(map);

        marker.bindPopup(`
            <b>${zone.name}</b><br>
            Capacity: ${zone.capacity}<br>
            Available: ${zone.available}<br>
            Occupied: ${zone.capacity - zone.available}
        `);

        parkingMarkers.push(marker);
    });
}


// ==================================
// 6. PARKING ZONE LIST
// ==================================

function displayParkingZones() {

    const list = document.getElementById("parkingList");

    list.innerHTML = "";

    parkingZones.forEach(zone => {

        const card = document.createElement("div");
        card.className = "parking-card";

        const details = document.createElement("div");

        const heading = document.createElement("h3");
        heading.textContent = zone.name;

        const info = document.createElement("p");

        info.textContent =
            `Available: ${zone.available} | Occupied: ${zone.capacity - zone.available}`;

        details.appendChild(heading);
        details.appendChild(info);

        const button = document.createElement("button");
        button.textContent = "View on Map";

        button.onclick = () => {
            map.setView([zone.lat, zone.lng], 16);
        };

        card.appendChild(details);
        card.appendChild(button);

        list.appendChild(card);
    });
}


// ==================================
// 7. REFRESH DASHBOARD
// ==================================

function refreshDashboard() {

    updateStats();
    drawParkingMarkers();
    displayParkingZones();
}


// ==================================
// 8. DISTANCE CALCULATION
// ==================================

function calculateDistance(lat1, lon1, lat2, lon2) {

    const R = 6371000;

    const rad = degrees => degrees * Math.PI / 180;

    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(rad(lat1)) *
        Math.cos(rad(lat2)) *
        Math.sin(dLon / 2) ** 2;

    return R * 2 * Math.atan2(
        Math.sqrt(a),
        Math.sqrt(1 - a)
    );
}


// ==================================
// 9. FIND NEAREST ZONE
// ==================================

function findNearestZone(lat, lng) {

    let nearestZone = null;
    let nearestDistance = Infinity;

    parkingZones.forEach(zone => {

        const distance = calculateDistance(
            lat,
            lng,
            zone.lat,
            zone.lng
        );

        if (distance < nearestDistance) {

            nearestDistance = distance;
            nearestZone = zone;
        }
    });

    return {
        zone: nearestZone,
        distance: nearestDistance
    };
}


// ==================================
// 10. DATABASE CHECK-IN
// ==================================

async function confirmParking(zone) {

    if (processingParking) return;

    processingParking = true;

    try {

        const response = await fetch("/api/check-in", {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                zone_id: zone.id
            })
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || "Check-in failed");
        }

        activeSessionId = result.session_id;

        await loadZones();

        showGPSStatus(
            `Parking confirmed at ${zone.name}. Status: OCCUPIED.`,
            "active"
        );

    } catch (error) {

        alert(error.message);

        await loadZones();

        showGPSStatus(error.message, "warning");

    } finally {

        processingParking = false;
    }
}


// ==================================
// 11. DATABASE CHECK-OUT
// ==================================

async function confirmDeparture() {

    if (processingParking || activeSessionId === null) return;

    processingParking = true;

    try {

        const response = await fetch("/api/check-out", {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                session_id: activeSessionId
            })
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || "Check-out failed");
        }

        activeSessionId = null;
        insideZoneId = null;
        dismissedExit = false;

        await loadZones();

        showGPSStatus(
            "Parking session closed. Space marked AVAILABLE.",
            "active"
        );

    } catch (error) {

        alert(error.message);

        await loadZones();

        showGPSStatus(error.message, "warning");

    } finally {

        processingParking = false;
    }
}


// ==================================
// 12. GPS LOCATION PROCESSING
// ==================================

async function handleGPSPosition(position) {

    if (processingParking) return;

    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const accuracy = position.coords.accuracy;

    // Update user marker

    if (userMarker) {

        userMarker.setLatLng([lat, lng]);

    } else {

        userMarker = L.circleMarker(
            [lat, lng],
            {
                radius: 9,
                color: "#2563eb",
                fillColor: "#2563eb",
                fillOpacity: 1
            }
        ).addTo(map);

        userMarker.bindPopup("Your current location");
    }

    if (accuracy > 50) {

        showGPSStatus(
            `GPS accuracy: ${Math.round(accuracy)}m. Waiting for better signal.`,
            "warning"
        );

        return;
    }

    if (parkingZones.length === 0) return;

    // Check active session

    if (activeSessionId !== null) {

        const activeZone = parkingZones.find(
            zone => zone.id === insideZoneId
        );

        if (!activeZone) return;

        const distance = calculateDistance(
            lat, lng,
            activeZone.lat, activeZone.lng
        );

        if (distance <= EXIT_RADIUS) {

            dismissedExit = false;

            showGPSStatus(
                `Parking active: ${activeZone.name}`,
                "active"
            );

            return;
        }

        if (!dismissedExit) {

            const leaving = confirm(
                `You have left ${activeZone.name} geofence.\n\nHave you left your parking space?`
            );

            if (leaving) {

                await confirmDeparture();

            } else {

                dismissedExit = true;

                showGPSStatus(
                    "Parking session remains active.",
                    "warning"
                );
            }
        }

        return;
    }

    // Check nearest parking zone

    const result = findNearestZone(lat, lng);

    const zone = result.zone;

    if (!zone) return;

    if (result.distance <= ENTRY_RADIUS) {

        insideZoneId = zone.id;

        if (dismissedEntryZoneId === zone.id) return;

        const parked = confirm(
            `You entered ${zone.name} geofence.\n\nHave you parked your vehicle?`
        );

        if (parked) {

            if (zone.available <= 0) {

                alert("This parking zone is full.");

                dismissedEntryZoneId = zone.id;

                return;
            }

            dismissedEntryZoneId = zone.id;

            await confirmParking(zone);

        } else {

            dismissedEntryZoneId = zone.id;

            showGPSStatus(
                "Parking not confirmed.",
                "warning"
            );
        }

    } else {

        insideZoneId = null;
        dismissedEntryZoneId = null;

        showGPSStatus(
            `GPS active. Nearest zone: ${zone.name} (${Math.round(result.distance)}m away).`,
            "active"
        );
    }
}


// ==================================
// 13. GPS ERROR HANDLING
// ==================================

function handleGPSError(error) {

    showGPSStatus(
        `GPS error: ${error.message}`,
        "warning"
    );
}


// ==================================
// 14. START GPS TRACKING
// ==================================

const locationBtn = document.getElementById("locationBtn");

locationBtn.addEventListener("click", () => {

    if (!navigator.geolocation) {

        showGPSStatus(
            "Your browser does not support GPS.",
            "warning"
        );

        return;
    }

    if (watchId !== null) return;

    showGPSStatus("Requesting GPS permission...");

    watchId = navigator.geolocation.watchPosition(
        handleGPSPosition,
        handleGPSError,
        {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 20000
        }
    );

    locationBtn.textContent = "GPS Tracking Active";
    locationBtn.disabled = true;
});



// ==================================
// 15. INITIALIZE APPLICATION
// ==================================

loadZones();

// Automatically synchronize parking data
// Every 3 seconds from the Flask database

setInterval(() => {
    loadZones();
}, 3000)
console.log("ParkSmart live synchronization initialized!");
// ==================================
// 15. PARKING SEARCH FOR JUDGES
// ==================================

const parkingSearch = document.getElementById("parkingSearch");
const searchParkingBtn = document.getElementById("searchParkingBtn");
const showAllZonesBtn = document.getElementById("showAllZonesBtn");
const searchMessage = document.getElementById("searchMessage");

function searchParkingZone() {


    const query = parkingSearch.value.trim().toLowerCase();

    if (!query) {
        searchMessage.textContent = "Please enter Sitabuldi, Dharampeth or Sadar.";
        return;
    }

    const selectedZone = parkingZones.find(zone =>
        zone.name.toLowerCase().includes(query)
    );

    if (!selectedZone) {
        searchMessage.textContent =
            "Region not found. Try Sitabuldi, Dharampeth or Sadar.";
        return;
    }

    // Zoom directly to the selected region
    map.setView(
        [selectedZone.lat, selectedZone.lng],
        17,
        { animate: true }
    );

    // Find and open its map marker
    const markerIndex = parkingZones.findIndex(
        zone => zone.id === selectedZone.id
    );

    const marker = parkingMarkers[markerIndex];
    // Display selected parking details
    const detailsPanel = document.getElementById("selectedParkingDetails");

    const occupied = selectedZone.capacity - selectedZone.available;

    detailsPanel.innerHTML = `
    <h3>Selected Parking: ${selectedZone.name}</h3>

    <div class="parking-stats">
        <p>Total Capacity: <strong>${selectedZone.capacity}</strong></p>
        <p>Available Spaces: <strong>${selectedZone.available}</strong></p>
        <p>Occupied Spaces: <strong>${occupied}</strong></p>
    </div>

    <button id="selectParkingBtn" type="button">
        Select This Parking
    </button>

    <p id="selectionMessage"></p>
`;

    document.getElementById("selectParkingBtn").addEventListener("click", () => {
        document.getElementById("selectionMessage").textContent =
            `${selectedZone.name} selected as your parking destination.`;
    });

    if (marker) {
        marker.openPopup();
    }

    searchMessage.textContent =
        `${selectedZone.name}: ${selectedZone.available} spaces available out of ${selectedZone.capacity}.`;

}

searchParkingBtn.addEventListener("click", searchParkingZone);

parkingSearch.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        searchParkingZone();
    }
});

// Show all three demonstration regions
showAllZonesBtn.addEventListener("click", () => {

    if (parkingZones.length === 0) {
        searchMessage.textContent = "Loading parking regions. Please wait.";
        return;
    }

    const bounds = L.latLngBounds(
        parkingZones.map(zone => [zone.lat, zone.lng])
    );

    map.fitBounds(bounds, {
        padding: [50, 50],
        maxZoom: 13,
        animate: true
    });

    parkingSearch.value = "";

    searchMessage.textContent =
        "Showing all three demonstration parking regions.";

});

// ==================================
// FIND PARKING NEAR ME
// ==================================

function calculateParkingDistance(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = value => value * Math.PI / 180;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) ** 2;

    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

document.getElementById("findNearMeBtn").addEventListener("click", () => {

    if (!navigator.geolocation) {
        searchMessage.textContent = "Your browser does not support GPS.";
        return;
    }

    searchMessage.textContent = "Finding your location...";

    navigator.geolocation.getCurrentPosition(
        position => {

            const userLat = position.coords.latitude;
            const userLng = position.coords.longitude;

            const availableZones = parkingZones.filter(
                zone => Number(zone.available) > 0
            );

            if (availableZones.length === 0) {
                searchMessage.textContent =
                    "No parking spaces are currently available.";
                return;
            }

            const nearestZone = availableZones
                .map(zone => ({
                    ...zone,
                    distance: calculateParkingDistance(
                        userLat,
                        userLng,
                        Number(zone.lat),
                        Number(zone.lng)
                    )
                }))
                .sort((a, b) => a.distance - b.distance)[0];

            const distanceText = nearestZone.distance >= 1000
                ? `${(nearestZone.distance / 1000).toFixed(2)} km`
                : `${Math.round(nearestZone.distance)} metres`;

            parkingSearch.value = nearestZone.name;
            searchParkingZone();

            searchMessage.textContent =
                `Nearest available demo region: ${nearestZone.name}, ` +
                `${distanceText} away. ` +
                `${nearestZone.available} spaces available.`;

        },
        error => {
            searchMessage.textContent =
                "Unable to get your location. Please allow GPS permission or use Demo Mode.";
        },
        {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 10000
        }
    );
});
