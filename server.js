import express from 'express';
import cors from 'cors';
import mysql from 'mysql2/promise';

const app = express();
app.use(cors());
app.use(express.json());

const dbPool = mysql.createPool({
    host: 'localhost',
    user: 'drone_user',
    password: '',
    database: 'drone_db',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// --- Helper Functions ---
function isPointInPolygon(point, polygon) {
    let { x, y } = point;
    let isInside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        let xi = polygon[i].x, yi = polygon[i].y;
        let xj = polygon[j].x, yj = polygon[j].y;
        let intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if (intersect) isInside = !isInside;
    }
    return isInside;
}

const formatMySqlDateTime = (isoString) => {
    if (!isoString) return null;
    try {
        const d = new Date(isoString);
        if (isNaN(d.getTime())) {
            throw new Error(`Invalid date string: ${isoString}`);
        }
        
        const year = d.getFullYear();
        const month = (d.getMonth() + 1).toString().padStart(2, '0');
        const day = d.getDate().toString().padStart(2, '0');
        const hours = d.getHours().toString().padStart(2, '0');
        const minutes = d.getMinutes().toString().padStart(2, '0');
        const seconds = d.getSeconds().toString().padStart(2, '0');
        
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    } catch (e) {
        console.error(e);
        return null;
    }
};

const conflictCheckQuery = `
    SELECT 1 FROM Schedule
    WHERE DroneID = ? 
      AND Status IN ('Approved', 'In-Progress', 'Planned', 'AwaitingOTP')
      AND (
          (ADDTIME(?, '-0:30:0') < DropTime) AND (SUBTIME(?, '0:30:0') > PickupTime)
      )
    LIMIT 1
`;

async function findNextAvailableSlot(connection, requestedPickupTime, durationMins, packageWeight) {
    const MAX_SCHEDULE_ATTEMPTS = 50; 
    const SLOT_INCREMENT_MINS = 15;
    let currentAttemptTime = new Date(requestedPickupTime.getTime());
    for (let i = 0; i < MAX_SCHEDULE_ATTEMPTS; i++) {
        const pickupTime = new Date(currentAttemptTime.getTime());
        const dropTime = new Date(pickupTime.getTime() + durationMins * 60000);
        const [capableDrones] = await connection.execute(
            "SELECT DroneID, Model, MaxPayload FROM Drone WHERE MaxPayload >= ? AND OperationStatus NOT IN ('Maintenance', 'Charging')",
            [packageWeight]
        );
        if (capableDrones.length === 0) {
            return { status: 'unavailable', message: 'No drones available for this payload.' };
        }
        let availableDrones = [];
        for (const drone of capableDrones) {
            const [conflicts] = await connection.query(conflictCheckQuery, [
                drone.DroneID,
                formatMySqlDateTime(pickupTime.toISOString()),
                formatMySqlDateTime(dropTime.toISOString())
            ]);
            if (conflicts.length === 0) {
                availableDrones.push(drone);
            }
        }
        if (availableDrones.length > 0) {
            const status = (i === 0) ? 'available' : 'rescheduled';
            return {
                status: status,
                drones: availableDrones,
                pickupTime: pickupTime.toISOString(),
                dropTime: dropTime.toISOString(),
                message: `Slot found at ${pickupTime.toLocaleString()}`
            };
        }
        currentAttemptTime.setMinutes(currentAttemptTime.getMinutes() + SLOT_INCREMENT_MINS);
    }
    return { status: 'unavailable', message: 'No available time slots in the next 12 hours.' };
}

function interpolateLocation(startCoords, endCoords, fraction) {
    const [startX, startY] = startCoords.split(',').map(Number);
    const [endX, endY] = endCoords.split(',').map(Number);
    
    const newX = Math.round(startX + (endX - startX) * fraction);
    const newY = Math.round(startY + (endY - startY) * fraction);
    
    return `${newX},${newY}`;
}


// --- API Endpoints ---
const apiRouter = express.Router();

// POST /api/customers/login
apiRouter.post('/customers/login', async (req, res) => {
    const { contactInfo, password } = req.body;
    if (!contactInfo || !password) {
        return res.status(400).json({ message: "Email and password required." });
    }
    
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute(
            "SELECT * FROM Customer WHERE ContactInfo = ? AND Password = ?", 
            [contactInfo, password]
        );
        
        if (rows.length > 0) {
            res.json(rows[0]); 
        } else {
            res.status(401).json({ message: 'Invalid email or password.' });
        }
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/customers/register
apiRouter.post('/customers/register', async (req, res) => {
    const { name, contactInfo, password } = req.body;
    
    if (!name || !contactInfo || !password) {
        return res.status(400).json({ message: "All fields are required." });
    }

    let connection;
    try {
        connection = await dbPool.getConnection();
        
        const [existing] = await connection.execute("SELECT * FROM Customer WHERE ContactInfo = ?", [contactInfo]);
        if (existing.length > 0) {
            return res.status(409).json({ message: "User with this email already exists." });
        }

        const [result] = await connection.execute(
            "INSERT INTO Customer (Name, ContactInfo, Password) VALUES (?, ?, ?)", 
            [name, contactInfo, password]
        );
        
        res.status(201).json({ 
            success: true, 
            message: "Registration successful! Please log in.",
            CustomerID: result.insertId 
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/managers/login
apiRouter.post('/managers/login', async (req, res) => {
    const { contactInfo, password } = req.body;
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute(
            "SELECT * FROM Manager WHERE ContactInfo = ? AND Password = ?", 
            [contactInfo, password]
        );
        
        if (rows.length > 0) {
            res.json(rows[0]); 
        } else {
            res.status(401).json({ message: 'Invalid manager email or password.' });
        }
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/orders/check-feasibility
apiRouter.post('/orders/check-feasibility', async (req, res) => {
    const { pickup, dropoff, packageWeight, requestedPickupTime } = req.body;
    const DELIVERY_DURATION_MINS = 30; 
    const COST_PER_DELIVERY = 15.00; 
    
    let connection;
    try {
        connection = await dbPool.getConnection();
        
        const [zones] = await connection.execute("SELECT * FROM RegulationZone WHERE RestrictionType = 'NoFly'");
        for (const zone of zones) {
            const polygon = JSON.parse(zone.BoundingBoxCoords);
            if (isPointInPolygon(pickup, polygon) || isPointInPolygon(dropoff, polygon)) {
                return res.status(400).json({ message: `Feasibility check failed: Location is inside a No-Fly Zone (${zone.ZoneName}).` });
            }
        }
        
        const slot = await findNextAvailableSlot(
            connection,
            new Date(requestedPickupTime),
            DELIVERY_DURATION_MINS,
            packageWeight
        );
        
        if (slot.status === 'unavailable') {
            return res.status(400).json({ message: slot.message });
        }

        res.json({
            status: slot.status,
            message: slot.message,
            cost: COST_PER_DELIVERY,
            pickupTime: slot.pickupTime,
            dropTime: slot.dropTime,
            availableDroneId: slot.drones[0].DroneID
        });

    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/orders
apiRouter.post('/orders', async (req, res) => {
    const { customerId, packageWeight, cost, pickupTime, dropTime, pickup, dropoff, availableDroneId } = req.body;
    
    const formattedPickupTime = formatMySqlDateTime(pickupTime);
    const formattedDropTime = formatMySqlDateTime(dropTime);
    
    if (!formattedPickupTime || !formattedDropTime) {
        return res.status(400).json({ message: "Invalid datetime format." });
    }

    let connection;
    try {
        connection = await dbPool.getConnection();
        await connection.beginTransaction();

        const [orderResult] = await connection.execute(
            "INSERT INTO `Order` (CustomerID, PackageWeight, Cost, Status, PickupCoords, DropCoords) VALUES (?, ?, ?, ?, ?, ?)",
            [customerId, packageWeight, cost, 'Scheduled', `${pickup.x},${pickup.y}`, `${dropoff.x},${dropoff.y}`]
        );
        const newOrderId = orderResult.insertId;

        let isFlagged = false;
        let complianceStatus = 'Pass';
        let complianceRemarks = 'Auto-approved by pre-flight check';
        let scheduleStatus = 'Planned'; 

        if (packageWeight > 4) {
            isFlagged = true;
            complianceRemarks = 'Package > 4kg. Requires manager review.';
        }
        
        if (dropoff.x > 400 && dropoff.y > 400) { 
             isFlagged = true;
             complianceRemarks = 'Route intersects time-restricted zone. Manager review required.';
        }
        
        if(isFlagged) {
            complianceStatus = 'Flagged';
            scheduleStatus = 'Flagged'; 
        }

        const [scheduleResult] = await connection.execute(
            "INSERT INTO Schedule (OrderID, DroneID, Status, PickupTime, DropTime) VALUES (?, ?, ?, ?, ?)",
            [newOrderId, availableDroneId, scheduleStatus, formattedPickupTime, formattedDropTime]
        );
        const newScheduleId = scheduleResult.insertId;
        
        await connection.execute(
            "INSERT INTO ComplianceLog (ScheduleID, Compliance, Remarks) VALUES (?, ?, ?)",
            [newScheduleId, complianceStatus, complianceRemarks]
        );
        
        await connection.commit();
        res.status(201).json({ 
            message: `Order created successfully. Status: ${scheduleStatus}`, 
            orderId: newOrderId 
        });

    } catch (err) {
        if (connection) await connection.rollback();
        console.error("Order creation error:", err);
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// GET /api/orders/my-orders/:customerId
apiRouter.get('/orders/my-orders/:customerId', async (req, res) => {
    const { customerId } = req.params;
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute(
            `SELECT o.*, s.Status as ScheduleStatus, s.DroneID 
             FROM \`Order\` o 
             LEFT JOIN Schedule s ON o.OrderID = s.OrderID 
             WHERE o.CustomerID = ? 
             ORDER BY o.OrderID DESC`,
            [customerId]
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/orders/complete
apiRouter.post('/orders/complete', async (req, res) => {
    const { orderId, otp } = req.body;
    
    if (otp !== '1234') {
        return res.status(400).json({ message: 'Invalid OTP.' });
    }

    let connection;
    try {
        connection = await dbPool.getConnection();
        
        const [schedules] = await connection.execute("SELECT * FROM Schedule WHERE OrderID = ? AND Status = 'AwaitingOTP'", [orderId]);
        if (schedules.length === 0) {
            return res.status(400).json({ message: 'Order is not yet at the delivery location.'});
        }
        
        await connection.beginTransaction();

        await connection.execute(
            "UPDATE `Order` SET Status = 'Completed' WHERE OrderID = ?",
            [orderId]
        );
        
        await connection.execute(
            "UPDATE Schedule SET Status = 'Completed' WHERE OrderID = ?",
            [orderId]
        );
        
        await connection.commit();
        res.json({ message: 'Order completed successfully!' });
    } catch (err) {
        if (connection) await connection.rollback();
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// --- Drone Endpoints ---

// GET /api/drones
apiRouter.get('/drones', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute("SELECT * FROM Drone");
        res.json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// GET /api/drones/:id/location
// *** UPDATED LOGIC: Calculates position based on Sim Time ***
apiRouter.get('/drones/:id/location', async (req, res) => {
    const { id } = req.params;
    let connection;
    try {
        connection = await dbPool.getConnection();
        
        // 1. Get Sim Time
        const [settings] = await connection.execute("SELECT SettingValue FROM SystemSettings WHERE SettingKey = 'SimulationClock'");
        const simTime = new Date(settings[0].SettingValue).getTime();

        // 2. Check if this drone is currently flying in the simulation
        const [activeFlight] = await connection.execute(
            `SELECT s.ScheduleID, s.PickupTime, s.DropTime 
             FROM Schedule s 
             WHERE s.DroneID = ? AND s.Status = 'In-Progress'`,
            [id]
        );

        if (activeFlight.length > 0) {
            // CALCULATE POSITION
            const flight = activeFlight[0];
            
            // Re-running query with correct JOIN to get coordinates
            const [fixedFlight] = await connection.execute(
                `SELECT o.PickupCoords, o.DropCoords, s.PickupTime, s.DropTime 
                 FROM Schedule s 
                 JOIN \`Order\` o ON s.OrderID = o.OrderID 
                 WHERE s.DroneID = ? AND s.Status = 'In-Progress'`,
                [id]
            );

            if (fixedFlight.length > 0) {
                const f = fixedFlight[0];
                const startTime = new Date(f.PickupTime).getTime();
                const endTime = new Date(f.DropTime).getTime();
                
                const duration = endTime - startTime;
                const elapsed = simTime - startTime;
                const fraction = Math.min(Math.max(elapsed / duration, 0), 1);
                
                const interpolatedPos = interpolateLocation(f.PickupCoords, f.DropCoords, fraction);
                
                return res.json({ location: interpolatedPos });
            }
        }

        // Fallback: Return static location from Drone table
        const [rows] = await connection.execute("SELECT Location FROM Drone WHERE DroneID = ?", [id]);
        if (rows.length > 0) {
            res.json({ location: rows[0].Location });
        } else {
            res.status(404).json({ message: "Drone not found." });
        }
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});


// GET /api/drones/available-for-schedule
apiRouter.get('/drones/available-for-schedule', async (req, res) => {
    const { pickupTime, dropTime, packageWeight } = req.query;

    if (!pickupTime || !dropTime || !packageWeight) {
        return res.status(400).json({ message: "Missing required query parameters." });
    }
    
    let connection;
    try {
        connection = await dbPool.getConnection();
        
        const durationMins = (new Date(dropTime).getTime() - new Date(pickupTime).getTime()) / 60000;
        
        const slot = await findNextAvailableSlot(
            connection,
            new Date(pickupTime),
            durationMins, 
            parseFloat(packageWeight)
        );
        
        res.json(slot); 
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// --- Schedule & Manager Endpoints ---

// GET /api/schedules/flagged
apiRouter.get('/schedules/flagged', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute(
            `SELECT s.ScheduleID, s.DroneID, s.PickupTime, s.DropTime, 
                    o.PackageWeight, 
                    c.Remarks 
             FROM Schedule s
             JOIN \`Order\` o ON s.OrderID = o.OrderID
             JOIN ComplianceLog c ON s.ScheduleID = c.ScheduleID
             WHERE s.Status = 'Flagged'`
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/schedules/update
apiRouter.post('/schedules/update', async (req, res) => {
    const { scheduleId, droneId, managerId, pickupTime, dropTime } = req.body;
    
    const formattedPickupTime = formatMySqlDateTime(pickupTime);
    const formattedDropTime = formatMySqlDateTime(dropTime);
    
    if (!formattedPickupTime || !formattedDropTime) {
        return res.status(400).json({ message: "Invalid datetime format." });
    }

    let connection;
    try {
        connection = await dbPool.getConnection();
        await connection.beginTransaction();

        const [conflicts] = await connection.query(conflictCheckQuery, [
            droneId,
            formattedPickupTime,
            formattedDropTime
        ]);
        
        if (conflicts.length > 0) {
            throw new Error("Conflict: This drone is already scheduled at that new time.");
        }
        
        await connection.execute(
            `UPDATE Schedule SET 
                DroneID = ?, 
                ManagerID = ?, 
                Status = 'Approved', 
                PickupTime = ?, 
                DropTime = ? 
             WHERE ScheduleID = ?`,
            [droneId, managerId, formattedPickupTime, formattedDropTime, scheduleId]
        );
        
        const newRemarks = `Manually rescheduled by Manager ${managerId} to ${formattedPickupTime} with Drone ${droneId}.`;
        await connection.execute(
            "UPDATE ComplianceLog SET Compliance = 'Pass', Remarks = ? WHERE ScheduleID = ?",
            [newRemarks, scheduleId]
        );
        
        await connection.commit();
        res.json({ success: true, message: "Schedule successfully rescheduled and approved." });

    } catch (err) {
        if (connection) await connection.rollback();
        if (err.message.startsWith("Conflict:")) {
            res.status(409).json({ message: err.message });
        } else {
            res.status(500).json({ message: err.message });
        }
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/drones/:id/set-maintenance
apiRouter.post('/drones/:id/set-maintenance', async (req, res) => {
    const { id } = req.params;
    let connection;
    try {
        connection = await dbPool.getConnection();
        await connection.beginTransaction();
        
        await connection.execute(
            "UPDATE Drone SET OperationStatus = 'Maintenance' WHERE DroneID = ?",
            [id]
        );
        
        const [activeSchedules] = await connection.execute(
            "SELECT ScheduleID FROM Schedule WHERE DroneID = ? AND Status IN ('Planned', 'Approved', 'In-Progress')",
            [id]
        );

        if (activeSchedules.length > 0) {
            const scheduleIds = activeSchedules.map(s => s.ScheduleID);
            
            await connection.execute(
                `UPDATE Schedule SET Status = 'Flagged' WHERE ScheduleID IN (${scheduleIds.map(() => '?').join(',')})`,
                scheduleIds
            );
            
            const remark = `Drone ${id} set to Maintenance. Reschedule required.`;
            await connection.execute(
                `UPDATE ComplianceLog SET Compliance = 'Flagged', Remarks = ? WHERE ScheduleID IN (${scheduleIds.map(() => '?').join(',')})`,
                [remark, ...scheduleIds]
            );
        }

        await connection.commit();
        res.json({ success: true, message: `Drone ${id} set to Maintenance. ${activeSchedules.length} schedules flagged for review.` });

    } catch (err) {
        if (connection) await connection.rollback();
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/drones/:id/set-idle
apiRouter.post('/drones/:id/set-idle', async (req, res) => {
    const { id } = req.params;
    let connection;
    try {
        connection = await dbPool.getConnection();
        
        await connection.execute(
            "UPDATE Drone SET OperationStatus = 'Idle', BatteryStatus = 100, Location = '10,10' WHERE DroneID = ?",
            [id]
        );
        
        res.json({ success: true, message: `Drone ${id} is now Idle and back in the fleet.` });

    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});


// --- Authority Endpoints ---

// GET /api/regulation-zones
apiRouter.get('/regulation-zones', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute("SELECT * FROM RegulationZone");
        res.json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// POST /api/regulation-zones
apiRouter.post('/regulation-zones', async (req, res) => {
    const { zoneName, points, time, type } = req.body;
    const coordsJson = JSON.stringify(points); 
    
    let connection;
    try {
        connection = await dbPool.getConnection();
        await connection.execute(
            "INSERT INTO RegulationZone (ZoneName, BoundingBoxCoords, RestrictedTime, RestrictionType) VALUES (?, ?, ?, ?)",
            [zoneName, coordsJson, time, type]
        );
        res.status(201).json({ success: true, message: 'Regulation zone added.' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// GET /api/audits
apiRouter.get('/audits', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute(
            `SELECT s.ScheduleID, s.Status, o.PickupCoords, o.DropCoords, c.Compliance, c.Remarks 
             FROM Schedule s
             JOIN ComplianceLog c ON s.ScheduleID = c.ScheduleID
             JOIN \`Order\` o ON s.OrderID = o.OrderID
             ORDER BY s.ScheduleID DESC`
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// --- SIMULATION ENDPOINT ---

// POST /api/simulation/tick
// *** REWRITTEN FOR STABILITY ***
apiRouter.post('/simulation/tick', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        await connection.beginTransaction();

        // 1. Get Current Clock AND LOCK THE ROW
        // 'FOR UPDATE' prevents other requests from reading the old time while this request is processing
        // ... inside the try block ...
        const [rows] = await connection.execute("SELECT SettingValue FROM SystemSettings WHERE SettingKey = 'SimulationClock' FOR UPDATE");

        let currentSimString = rows[0]?.SettingValue;

        // 1. SAFETY: If DB is empty, create a starting time
        if (!currentSimString) {
            // Use strict UTC string for initialization
            currentSimString = new Date().toISOString().replace('T', ' ').substring(0, 19);
            await connection.execute(
                "INSERT INTO SystemSettings (SettingKey, SettingValue) VALUES ('SimulationClock', ?)", 
                [currentSimString]
            );
        }

        // 2. PARSE: Manually force the string to be treated as UTC
        // We take "2025-11-18 14:00:00" -> replace space with T -> add Z -> "2025-11-18T14:00:00Z"
        // This guarantees the Date object is created in UTC, ignoring your PC's timezone.
        const cleanString = currentSimString.replace(' ', 'T') + 'Z';
        const currentSimTime = new Date(cleanString);

        // 3. ADD 15 MINUTES
        const nextSimTime = new Date(currentSimTime.getTime() + 15 * 60000);

        // 4. FORMAT: Convert back to simple string without timezone info
        const nextSimTimeSql = nextSimTime.toISOString().replace('T', ' ').substring(0, 19);

        console.log(`[TICK] Input: ${currentSimString} | Clean: ${cleanString} | Output: ${nextSimTimeSql}`);

        await connection.execute(
            "UPDATE SystemSettings SET SettingValue = ? WHERE SettingKey = 'SimulationClock'", 
            [nextSimTimeSql]
        );


        let messages = [`Clock advanced to ${nextSimTime.toUTCString()}`];

        // 4. Start pending approved schedules
        const [toStart] = await connection.execute(
            `SELECT s.ScheduleID, s.OrderID, s.DroneID, o.PickupCoords 
             FROM Schedule s
             JOIN \`Order\` o ON s.OrderID = o.OrderID
             WHERE s.Status = 'Approved' AND s.PickupTime <= ?`,
            [nextSimTimeSql]
        );
        
        for (const s of toStart) {
            await connection.execute("UPDATE Schedule SET Status = 'In-Progress' WHERE ScheduleID = ?", [s.ScheduleID]);
            await connection.execute("UPDATE `Order` SET Status = 'In-Flight' WHERE OrderID = ?", [s.OrderID]);
            await connection.execute("UPDATE Drone SET OperationStatus = 'In-Flight', Location = ? WHERE DroneID = ?", [s.PickupCoords, s.DroneID]);
            messages.push(`Schedule ${s.ScheduleID} started.`);
        }

        // 5. Move In-Progress drones
        const [inProgress] = await connection.execute(
            `SELECT s.ScheduleID, s.DroneID, s.PickupTime, s.DropTime, o.PickupCoords, o.DropCoords 
             FROM Schedule s
             JOIN \`Order\` o ON s.OrderID = o.OrderID
             WHERE s.Status = 'In-Progress'`
        );

        for (const s of inProgress) {
            const startTime = new Date(s.PickupTime).getTime();
            const endTime = new Date(s.DropTime).getTime();
            
            if (nextSimTimeMs >= endTime) {
                // Flight done
                await connection.execute("UPDATE Schedule SET Status = 'AwaitingOTP' WHERE ScheduleID = ?", [s.ScheduleID]);
                await connection.execute("UPDATE `Order` SET Status = 'Delivered' WHERE OrderID = ?", [s.OrderID]);
                await connection.execute("UPDATE Drone SET OperationStatus = 'Idle', Location = ? WHERE DroneID = ?", [s.DropCoords, s.DroneID]);
                messages.push(`Schedule ${s.ScheduleID} arrived at destination.`);
            } else {
                // Drone is moving
                // Calculate fraction of flight completed at THIS tick time
                const duration = endTime - startTime;
                const elapsed = nextSimTimeMs - startTime;
                const fraction = Math.min(Math.max(elapsed / duration, 0), 1);
                
                // Just for logging/debugging (The actual position is interpolated by the frontend/tracking API)
                const newLocation = interpolateLocation(s.PickupCoords, s.DropCoords, fraction);
                // Optionally update the drone's location in DB for reference
                await connection.execute("UPDATE Drone SET Location = ? WHERE DroneID = ?", [newLocation, s.DroneID]);
            }
        }
        
        await connection.commit();
        res.json({ 
            success: true, 
            message: messages.join('\n'), 
            newClock: nextSimTime.toISOString() 
        });

    } catch (err) {
        if (connection) await connection.rollback();
        console.error("Simulation tick error:", err);
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// GET /api/simulation/clock
// Ensure this returns the correct time
apiRouter.get('/simulation/clock', async (req, res) => {
    let connection;
    try {
        connection = await dbPool.getConnection();
        const [rows] = await connection.execute("SELECT SettingValue FROM SystemSettings WHERE SettingKey = 'SimulationClock'");
        if (rows.length > 0) {
             // Convert MySQL date string to JS Date to verify validity
             const d = new Date(rows[0].SettingValue);
             res.json({ clock: d.toISOString() });
        } else {
             // Initialize if missing
             const now = new Date();
             await connection.execute("INSERT INTO SystemSettings (SettingKey, SettingValue) VALUES ('SimulationClock', ?)", [formatMySqlDateTime(now.toISOString())]);
             res.json({ clock: now.toISOString() });
        }
    } catch (err) {
        res.status(500).json({ message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

app.use('/api', apiRouter);

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`Backend server running at http://localhost:${PORT}`);
    dbPool.query('SELECT 1').then(() => console.log('DB Connected!')).catch(err => console.error(err));
});