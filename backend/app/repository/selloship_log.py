from datetime import datetime, timedelta, timezone

from app.models.selloship_log import SELLOSHIP_LOG_COLLECTION, SELLOSHIP_LOG_RETENTION_DAYS


async def insert_selloship_log(db, doc: dict):
    if db is None:
        return
    await db[SELLOSHIP_LOG_COLLECTION].insert_one(dict(doc))


async def list_selloship_logs(
    db,
    *,
    limit: int = 200,
    status: str | None = None,
    action: str | None = None,
    order_number: str | None = None,
) -> list[dict]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=SELLOSHIP_LOG_RETENTION_DAYS)
    query: dict = {"createdAtDt": {"$gte": cutoff}}
    if status:
        query["status"] = status
    if action:
        query["action"] = action
    if order_number:
        query["orderNumber"] = order_number.strip().upper()

    cursor = (
        db[SELLOSHIP_LOG_COLLECTION]
        .find(query, {"_id": 0, "createdAtDt": 0})
        .sort("createdAt", -1)
        .limit(max(1, min(limit, 500)))
    )
    return await cursor.to_list(length=None)
