SELLOSHIP_LOG_COLLECTION = "selloship_logs"
SELLOSHIP_LOG_RETENTION_DAYS = 15


async def setup_selloship_log_indexes(db):
    col = db[SELLOSHIP_LOG_COLLECTION]
    # Automatically purge logs older than 15 days
    await col.create_index("createdAtDt", expireAfterSeconds=SELLOSHIP_LOG_RETENTION_DAYS * 24 * 60 * 60)
    await col.create_index([("createdAt", -1)])
    await col.create_index("orderId")
    await col.create_index("orderNumber")
