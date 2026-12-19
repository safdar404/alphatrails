/* Generated from backend/app/seed.json. Demo data set used by demo mode. */
window.TF = window.TF || {}; window.TF.SEED = {
  "organization": {"name": "TerraFleet Logistics (demo)"},
  "users": [
    {"email": "admin@terrafleet.io", "name": "Admin User", "role": "admin", "password": "Admin@123"},
    {"email": "dispatch@terrafleet.io", "name": "Dispatch Desk", "role": "dispatcher", "password": "Dispatch@123"},
    {"email": "viewer@terrafleet.io", "name": "Read Only", "role": "viewer", "password": "Viewer@123"}
  ],
  "warehouses": [
    {"code": "WH-01", "name": "Houston Main", "address": "8200 East Fwy, Houston, TX", "lat": 29.7714, "lng": -95.2855, "capacity": 12000, "contact": "+1 713 555 0101"},
    {"code": "WH-02", "name": "Baton Rouge Hub", "address": "4200 Plank Rd, Baton Rouge, LA", "lat": 30.4880, "lng": -91.1515, "capacity": 8000, "contact": "+1 225 555 0144"},
    {"code": "WH-03", "name": "Dallas North", "address": "2500 Irving Blvd, Dallas, TX", "lat": 32.8010, "lng": -96.8520, "capacity": 15000, "contact": "+1 214 555 0190"}
  ],
  "drop_points": [
    {"code": "DP-01", "name": "Beaumont Depot", "address": "Beaumont, TX", "lat": 30.0802, "lng": -94.1266, "window": "08:00-12:00"},
    {"code": "DP-02", "name": "Lake Charles Store", "address": "Lake Charles, LA", "lat": 30.2266, "lng": -93.2174, "window": "09:00-13:00"},
    {"code": "DP-03", "name": "Lafayette Retail Park", "address": "Lafayette, LA", "lat": 30.2241, "lng": -92.0198, "window": "10:00-15:00"},
    {"code": "DP-04", "name": "New Orleans Port Gate", "address": "New Orleans, LA", "lat": 29.9511, "lng": -90.0715, "window": "12:00-18:00"},
    {"code": "DP-05", "name": "Alexandria Clinic Supply", "address": "Alexandria, LA", "lat": 31.3113, "lng": -92.4451, "window": "09:00-17:00"},
    {"code": "DP-06", "name": "Shreveport Center", "address": "Shreveport, LA", "lat": 32.5252, "lng": -93.7502, "window": "08:00-16:00"},
    {"code": "DP-07", "name": "Galveston Pier", "address": "Galveston, TX", "lat": 29.3013, "lng": -94.7977, "window": "07:00-11:00"},
    {"code": "DP-08", "name": "Corpus Christi Yard", "address": "Corpus Christi, TX", "lat": 27.8006, "lng": -97.3964, "window": "08:00-14:00"},
    {"code": "DP-09", "name": "San Antonio West", "address": "San Antonio, TX", "lat": 29.4241, "lng": -98.4936, "window": "09:00-17:00"},
    {"code": "DP-10", "name": "Austin Tech Park", "address": "Austin, TX", "lat": 30.2672, "lng": -97.7431, "window": "10:00-16:00"},
    {"code": "DP-11", "name": "Tyler Distribution", "address": "Tyler, TX", "lat": 32.3513, "lng": -95.3011, "window": "08:00-12:00"},
    {"code": "DP-12", "name": "Mobile Bay Store", "address": "Mobile, AL", "lat": 30.6954, "lng": -88.0399, "window": "11:00-17:00"}
  ],
  "vehicles": [
    {"code": "V-101", "name": "Gulf Runner", "type": "Truck", "plate": "TX-4471", "capacity_kg": 12000, "warehouse": "WH-01"},
    {"code": "V-102", "name": "Bayou Express", "type": "Van", "plate": "LA-2208", "capacity_kg": 3500, "warehouse": "WH-02"},
    {"code": "V-103", "name": "Lone Star Hauler", "type": "Truck", "plate": "TX-9120", "capacity_kg": 18000, "warehouse": "WH-03"},
    {"code": "V-104", "name": "Coastal Sprint", "type": "Van", "plate": "TX-3315", "capacity_kg": 3000, "warehouse": "WH-01"},
    {"code": "V-105", "name": "Delta Freighter", "type": "Truck", "plate": "LA-7781", "capacity_kg": 14000, "warehouse": "WH-02"},
    {"code": "V-106", "name": "Metro Pickup", "type": "Pickup", "plate": "TX-1189", "capacity_kg": 900, "warehouse": "WH-03"}
  ],
  "hazards": [
    {"name": "Severe Storm", "kind": "storm", "severity": "high", "movement": "NE 45 km/h", "detail": "Wind 70-100 km/h, hail",
     "coords": [[-93.05,30.72],[-92.35,30.80],[-92.05,30.45],[-92.30,29.95],[-92.95,29.98],[-93.05,30.72]]},
    {"name": "Snow Band", "kind": "snow", "severity": "medium", "movement": "E 30 km/h", "detail": "3-8 cm, low visibility",
     "coords": [[-95.40,32.95],[-94.20,33.30],[-93.00,32.95],[-93.40,32.20],[-94.90,32.15],[-95.40,32.95]]},
    {"name": "Heavy Rain", "kind": "rain", "severity": "medium", "movement": "N 20 km/h", "detail": "Over 70 mm/h",
     "coords": [[-90.95,29.55],[-89.60,29.62],[-89.30,29.05],[-90.30,28.75],[-91.00,29.00],[-90.95,29.55]]},
    {"name": "High Wind", "kind": "wind", "severity": "low", "movement": "NW 25 km/h", "detail": "Gusts 70-90 km/h",
     "coords": [[-97.75,28.15],[-96.95,28.25],[-96.85,27.60],[-97.55,27.45],[-97.90,27.80],[-97.75,28.15]]}
  ],
  "closures": [
    {"name": "I-10 Landslide", "reason": "Landslide, road closed", "lat": 30.23, "lng": -92.62, "radius_km": 8}
  ],
  "plans": [
    {"code": "P-1001", "name": "Gulf Coast morning run", "warehouse": "WH-01", "vehicle": "V-101", "stops": ["DP-01", "DP-02", "DP-03", "DP-04"], "status": "active"},
    {"code": "P-1002", "name": "North Louisiana loop", "warehouse": "WH-02", "vehicle": "V-102", "stops": ["DP-05", "DP-06"], "status": "active"},
    {"code": "P-1003", "name": "Texas south run", "warehouse": "WH-03", "vehicle": "V-103", "stops": ["DP-10", "DP-09", "DP-08"], "status": "planned"}
  ]
}
;
