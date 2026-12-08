from app.config import settings

DELIVERY_SETTINGS_COLLECTION = "delivery_settings"
DELIVERY_SETTINGS_DOC_ID = "selloship_settings"

DEFAULT_ADDRESS = {
    "name": "Kapee Enterprise",
    "email": "",
    "phone": "",
    "address1": "",
    "address2": "",
    "city": "",
    "state": "",
    "pincode": "",
    "country": "India",
}

DEFAULT_DELIVERY_SETTINGS = {
    "provider": "selloship",
    "enabled": False,
    "mode": "Sandbox",  # "Live" | "Sandbox"
    "status": "Not Connected",  # "Connected" | "Not Connected" | "Error"
    "baseUrl": settings.SELLOSHIP_BASE_URL,
    "username": settings.SELLOSHIP_USERNAME,
    "password": settings.SELLOSHIP_PASSWORD,
    "serviceType": "Air",  # "Air" | "Surface"
    "isLabelPdf": True,
    "autoCreateWaybill": False,
    "defaultCourierId": "",
    "defaultCourierName": "",
    "defaultWeightGrams": 500,
    "defaultLengthCm": 15,
    "defaultBreadthCm": 15,
    "defaultHeightCm": 10,
    "pickupAddressId": "",
    "pickupAddress": dict(DEFAULT_ADDRESS),
    "returnAddressId": "",
    "returnSameAsPickup": True,
    "returnAddress": dict(DEFAULT_ADDRESS),
    "lastTestedAt": None,
    "lastError": "",
}
