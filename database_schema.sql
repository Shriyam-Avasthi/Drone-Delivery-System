-- This SQL script creates the database schema for the Drone Delivery System
-- v6: Added SystemSettings for Simulation Clock

-- 0. Run these commands first in your terminal:
-- DROP DATABASE IF EXISTS drone_db;
-- CREATE DATABASE drone_db;
-- GRANT ALL PRIVILEGES ON drone_db.* TO 'drone_user'@'localhost';
-- USE drone_db;

-- 1. CUSTOMER Entity
CREATE TABLE Customer (
    CustomerID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL UNIQUE,
    Password VARCHAR(255) NOT NULL
);

-- 2. DRONE Entity
CREATE TABLE Drone (
    DroneID INT AUTO_INCREMENT PRIMARY KEY,
    Model VARCHAR(50) NOT NULL,
    OperationStatus VARCHAR(20) NOT NULL DEFAULT 'Idle',
    Location VARCHAR(50) COMMENT 'Current "x,y" coordinates',
    BatteryStatus INT NOT NULL DEFAULT 100,
    MaxPayload DECIMAL(5, 2) NOT NULL
);

-- 3. MANAGER Entity
CREATE TABLE Manager (
    ManagerID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL UNIQUE,
    Password VARCHAR(255) NOT NULL
);

-- 4. AUTHORITY Entity
CREATE TABLE Authority (
    AuthorityID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL,
    Password VARCHAR(255) NOT NULL DEFAULT 'admin123'
);

-- 5. REGULATION_ZONE Entity
CREATE TABLE RegulationZone (
    ZoneID INT AUTO_INCREMENT PRIMARY KEY,
    ZoneName VARCHAR(100) NOT NULL,
    BoundingBoxCoords TEXT NOT NULL COMMENT 'JSON string of quadrilateral points',
    RestrictedTime VARCHAR(50),
    RestrictedAltitude DECIMAL(10, 2),
    RestrictionType VARCHAR(50) NOT NULL
);

-- 6. ORDER Entity
CREATE TABLE `Order` (
    OrderID INT AUTO_INCREMENT PRIMARY KEY,
    CustomerID INT NOT NULL,
    PackageWeight DECIMAL(5, 2) NOT NULL,
    Cost DECIMAL(10, 2) NOT NULL,
    Status ENUM('Pending', 'Scheduled', 'In-Flight', 'Delivered', 'Completed', 'Cancelled') NOT NULL DEFAULT 'Pending',
    TimeSlot VARCHAR(50),
    PickupCoords VARCHAR(50) NOT NULL,
    DropCoords VARCHAR(50) NOT NULL,
    FOREIGN KEY (CustomerID) REFERENCES Customer(CustomerID)
);

-- 7. SCHEDULE Entity
CREATE TABLE Schedule (
    ScheduleID INT AUTO_INCREMENT PRIMARY KEY,
    OrderID INT NOT NULL,
    DroneID INT NOT NULL,
    ManagerID INT,
    PickupTime DATETIME NOT NULL,
    DropTime DATETIME NOT NULL,
    Status ENUM('Planned', 'Approved', 'In-Progress', 'AwaitingOTP', 'Completed', 'Failed', 'Flagged') NOT NULL DEFAULT 'Planned',
    RoutePath TEXT,
    UNIQUE(OrderID),
    FOREIGN KEY (OrderID) REFERENCES `Order`(OrderID),
    FOREIGN KEY (DroneID) REFERENCES Drone(DroneID),
    FOREIGN KEY (ManagerID) REFERENCES Manager(ManagerID)
);

-- 8. COMPLIANCE_LOG Entity
CREATE TABLE ComplianceLog (
    LogID INT AUTO_INCREMENT PRIMARY KEY,
    ScheduleID INT NOT NULL,
    Compliance VARCHAR(20) NOT NULL,
    Remarks TEXT,
    Timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(ScheduleID),
    FOREIGN KEY (ScheduleID) REFERENCES Schedule(ScheduleID)
);

-- 9. AUDIT Entity
CREATE TABLE Audit (
    AuditID INT AUTO_INCREMENT PRIMARY KEY,
    AuthorityID INT NOT NULL,
    Timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    Query TEXT NOT NULL,
    Response TEXT,
    FOREIGN KEY (AuthorityID) REFERENCES Authority(AuthorityID)
);

-- 10. SYSTEM SETTINGS (New)
-- Stores global simulation state
CREATE TABLE SystemSettings (
    SettingKey VARCHAR(50) PRIMARY KEY,
    SettingValue VARCHAR(255) NOT NULL
);

-- 11. Add initial data
INSERT INTO SystemSettings (SettingKey, SettingValue) VALUES 
('SimulationClock', NOW()); -- Start clock at real time

INSERT INTO Customer (Name, ContactInfo, Password) VALUES 
('Alice Smith', 'alice@example.com', 'password123'),
('Bob Johnson', 'bob@example.com', 'password123');

INSERT INTO Manager (Name, ContactInfo, Password) VALUES 
('Sarah Connor', 'sc@manager.com', 'admin123');

INSERT INTO Authority (Name, ContactInfo, Password) VALUES 
('FAA', 'contact@faa.gov', 'admin123');

INSERT INTO Drone (Model, MaxPayload, OperationStatus, Location, BatteryStatus) VALUES 
('DJI-M300', 5.0, 'Idle', '10,10', 100),
('WingtraOne', 1.5, 'Idle', '20,20', 100),
('DJI-M300', 5.0, 'Maintenance', '50,50', 20);

INSERT INTO RegulationZone (ZoneName, BoundingBoxCoords, RestrictedTime, RestrictionType) VALUES
('Downtown NoFlyZone', '[{"x":100,"y":100},{"x":250,"y":100},{"x":250,"y":250},{"x":100,"y":250}]', 'All', 'NoFly');