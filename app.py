
from flask import Flask, render_template, jsonify, request
import sqlite3
from pathlib import Path

app = Flask(__name__)

DATABASE = Path(__file__).parent / "parksmart.db"


# 1. Database connection
def get_db():
    connection = sqlite3.connect(DATABASE, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


# 2. Create database tables and demo zones
def initialize_database():

    with get_db() as db:

        db.execute("""
            CREATE TABLE IF NOT EXISTS parking_zones (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                capacity INTEGER NOT NULL,
                available INTEGER NOT NULL
            )
        """)

        db.execute("""
            CREATE TABLE IF NOT EXISTS parking_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                zone_id INTEGER NOT NULL,
                start_time TEXT DEFAULT CURRENT_TIMESTAMP,
                end_time TEXT,
                status TEXT NOT NULL DEFAULT 'ACTIVE',
                FOREIGN KEY(zone_id) REFERENCES parking_zones(id)
            )
        """)

        # Insert demo zones only once
        count = db.execute(
            "SELECT COUNT(*) FROM parking_zones"
        ).fetchone()[0]

        if count == 0:

            demo_zones = [
                (1, "Sitabuldi Demo Zone", 21.1458, 79.0882, 10, 6),
                (2, "Dharampeth Demo Zone", 21.1395, 79.0615, 10, 7),
                (3, "Sadar Demo Zone", 21.1600, 79.0820, 10, 5)
            ]

            db.executemany("""
                INSERT INTO parking_zones
                (id, name, lat, lng, capacity, available)
                VALUES (?, ?, ?, ?, ?, ?)
            """, demo_zones)


# 3. Homepage
@app.route("/")
def home():
    return render_template("index.html")


# 4. Get all parking zones
@app.route("/api/zones", methods=["GET"])
def get_zones():

    with get_db() as db:

        zones = db.execute(
            "SELECT * FROM parking_zones ORDER BY id"
        ).fetchall()

        return jsonify([dict(zone) for zone in zones])


# 5. Parking check-in
@app.route("/api/check-in", methods=["POST"])
def check_in():

    data = request.get_json(silent=True) or {}
    zone_id = data.get("zone_id")

    if not isinstance(zone_id, int) or isinstance(zone_id, bool):
        return jsonify({"error": "Invalid parking zone ID"}), 400

    with get_db() as db:

        db.execute("BEGIN IMMEDIATE")

        zone = db.execute(
            "SELECT * FROM parking_zones WHERE id = ?",
            (zone_id,)
        ).fetchone()

        if zone is None:
            return jsonify({"error": "Parking zone not found"}), 404

        if zone["available"] <= 0:
            return jsonify({"error": "Parking zone is full"}), 409

        db.execute("""
            UPDATE parking_zones
            SET available = available - 1
            WHERE id = ?
        """, (zone_id,))

        cursor = db.execute("""
            INSERT INTO parking_sessions (zone_id)
            VALUES (?)
        """, (zone_id,))

        session_id = cursor.lastrowid

        return jsonify({
            "message": "Parking confirmed",
            "session_id": session_id,
            "zone_id": zone_id
        }), 201


# 6. Parking check-out
@app.route("/api/check-out", methods=["POST"])
def check_out():

    data = request.get_json(silent=True) or {}
    session_id = data.get("session_id")

    if not isinstance(session_id, int) or isinstance(session_id, bool):
        return jsonify({"error": "Invalid session ID"}), 400

    with get_db() as db:

        db.execute("BEGIN IMMEDIATE")

        session = db.execute("""
            SELECT * FROM parking_sessions
            WHERE id = ? AND status = 'ACTIVE'
        """, (session_id,)).fetchone()

        if session is None:
            return jsonify({
                "error": "Active parking session not found"
            }), 404

        db.execute("""
            UPDATE parking_sessions
            SET status = 'COMPLETED',
                end_time = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (session_id,))

        db.execute("""
            UPDATE parking_zones
            SET available = MIN(capacity, available + 1)
            WHERE id = ?
        """, (session["zone_id"],))

        return jsonify({
            "message": "Parking session closed",
            "session_id": session_id
        })


# 7. Start application
initialize_database()

if __name__ == "__main__":
    app.run(debug=True)
