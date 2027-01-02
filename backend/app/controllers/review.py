from datetime import datetime
from uuid import uuid4

from fastapi import APIRouter, Depends
from app.utils.dependencies import get_current_admin
from app.database.db import get_database
from app.schemas.review import ReviewSave, ReviewSubmit
from app.services import review as review_service

router = APIRouter(prefix="/api/reviews", tags=["Reviews"])


@router.get("", dependencies=[Depends(get_current_admin)])
async def list_reviews(db=Depends(get_database)):
    return await review_service.list_reviews(db)


@router.post("")
async def submit_review(body: ReviewSubmit, db=Depends(get_database)):
    review_id = f"rev-{uuid4().hex[:10]}"
    doc = {
        "type": "product",
        "productId": body.productId.strip(),
        "author": body.author.strip(),
        "rating": body.rating,
        "comment": body.comment.strip(),
        "date": datetime.now().strftime("%d %b %Y"),
        "status": "Approved",
        "verified": False,
        "helpful": 0,
        "photos": [],
    }
    return await review_service.save_review(db, review_id, doc)


@router.put("/{review_id}", dependencies=[Depends(get_current_admin)])
async def save_review(review_id: str, body: ReviewSave, db=Depends(get_database)):
    return await review_service.save_review(db, review_id, body.model_dump())


@router.delete("/{review_id}", dependencies=[Depends(get_current_admin)])
async def delete_review(review_id: str, db=Depends(get_database)):
    return await review_service.delete_review(db, review_id)
