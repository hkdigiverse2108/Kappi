from app.models.delivery_settings import DELIVERY_SETTINGS_COLLECTION, DELIVERY_SETTINGS_DOC_ID


async def get_delivery_settings(db):
    return await db[DELIVERY_SETTINGS_COLLECTION].find_one({"_id": DELIVERY_SETTINGS_DOC_ID}, {"_id": 0})


async def save_delivery_settings(db, settings: dict):
    await db[DELIVERY_SETTINGS_COLLECTION].replace_one({"_id": DELIVERY_SETTINGS_DOC_ID}, settings, upsert=True)
