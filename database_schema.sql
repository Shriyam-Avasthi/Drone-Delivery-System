CREATE TABLE Customer (
    CustomerID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL UNIQUE,
    Password VARCHAR(255) NOT NULL
);

CREATE TABLE Drone (
    DroneID INT AUTO_INCREMENT PRIMARY KEY,
    Model VARCHAR(50) NOT NULL,
    OperationStatus ENUM('Idle', 'In-Flight', 'AwaitingOTP', 'Maintenance') NOT NULL DEFAULT 'Idle',
    Location VARCHAR(50) COMMENT 'Current "x,y" coordinates',
    BatteryStatus INT NOT NULL DEFAULT 100,
    MaxPayload DECIMAL(5, 2) NOT NULL
);

CREATE TABLE Manager (
    ManagerID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL UNIQUE,
    Password VARCHAR(255) NOT NULL
);

CREATE TABLE Authority (
    AuthorityID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    ContactInfo VARCHAR(100) NOT NULL,
    Password VARCHAR(255) NOT NULL DEFAULT 'admin123'
);

CREATE TABLE RegulationZone (
    ZoneID INT AUTO_INCREMENT PRIMARY KEY,
    ZoneName VARCHAR(100) NOT NULL,
    BoundingBoxCoords TEXT NOT NULL COMMENT 'JSON string of quadrilateral points',
    RestrictedTime VARCHAR(50),
    RestrictedAltitude DECIMAL(10, 2),
    RestrictionType VARCHAR(50) NOT NULL
);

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

CREATE TABLE Schedule (
    ScheduleID INT AUTO_INCREMENT PRIMARY KEY,
    OrderID INT NOT NULL,
    DroneID INT NOT NULL,
    ManagerID INT,
    PickupTime DATETIME NOT NULL,
    DropTime DATETIME NOT NULL,
    Status ENUM('Approved', 'In-Progress', 'AwaitingOTP', 'Completed', 'Failed', 'Flagged') NOT NULL DEFAULT 'Approved',
    RoutePath TEXT,
    UNIQUE(OrderID),
    FOREIGN KEY (OrderID) REFERENCES `Order`(OrderID),
    FOREIGN KEY (DroneID) REFERENCES Drone(DroneID),
    FOREIGN KEY (ManagerID) REFERENCES Manager(ManagerID)
);

CREATE TABLE ComplianceLog (
    LogID INT AUTO_INCREMENT PRIMARY KEY,
    ScheduleID INT NOT NULL,
    Compliance VARCHAR(20) NOT NULL,
    Remarks TEXT,
    Timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(ScheduleID),
    FOREIGN KEY (ScheduleID) REFERENCES Schedule(ScheduleID)
);

CREATE TABLE Audit (
    AuditID INT AUTO_INCREMENT PRIMARY KEY,
    AuthorityID INT NOT NULL,
    Timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    Query TEXT NOT NULL,
    Response TEXT,
    FOREIGN KEY (AuthorityID) REFERENCES Authority(AuthorityID)
);

CREATE TABLE SystemSettings (
    SettingKey VARCHAR(50) PRIMARY KEY,
    SettingValue VARCHAR(255) NOT NULL
);

INSERT INTO SystemSettings (SettingKey, SettingValue) VALUES 
('SimulationClock', NOW());

INSERT INTO Customer (Name, ContactInfo, Password) VALUES 
('Alice Smith', 'alice@example.com', 'password123'),
('Bob Johnson', 'bob@example.com', 'password123');

INSERT INTO Manager (Name, ContactInfo, Password) VALUES 
('Sarah Connor', 'sc@manager.com', 'admin123');

INSERT INTO Authority (Name, ContactInfo, Password) VALUES 
('FAA', 'contact@faa.gov', 'admin123');

INSERT INTO Drone (Model, MaxPayload, OperationStatus, Location, BatteryStatus) VALUES 
('DJI-M300', 5.0, 'Idle', '0,0', 100),
('WingtraOne', 1.5, 'Idle', '0,0', 100),
('DJI-M300', 5.0, 'Maintenance', '0,0', 20);

INSERT INTO RegulationZone (ZoneName, BoundingBoxCoords, RestrictedTime, RestrictionType) VALUES
('Downtown NoFlyZone', '[{"x":100,"y":100},{"x":250,"y":100},{"x":250,"y":250},{"x":100,"y":250}]', 'All', 'NoFly');