from typing import Literal

from pydantic import BaseModel, Field, field_validator


def _strip(v):
    return v.strip() if isinstance(v, str) else v


class WarehouseAddress(BaseModel):
    name: str = ""
    email: str = ""
    phone: str = ""
    address1: str = ""
    address2: str = ""
    city: str = ""
    state: str = ""
    pincode: str = ""
    country: str = "India"

    _clean = field_validator(
        "name", "email", "phone", "address1", "address2", "city", "state", "pincode", "country", mode="before"
    )(_strip)


class DeliverySettingsUpdate(BaseModel):
    enabled: bool = False
    mode: Literal["Live", "Sandbox"] = "Sandbox"
    baseUrl: str = "https://selloship.com/api/lock_actvs/channels"
    username: str = ""
    password: str = ""
    serviceType: Literal["Air", "Surface"] = "Air"
    isLabelPdf: bool = True
    autoCreateWaybill: bool = False
    defaultCourierId: str = ""
    defaultCourierName: str = ""
    defaultWeightGrams: int = Field(default=500, ge=1, le=100000)
    defaultLengthCm: int = Field(default=15, ge=1, le=500)
    defaultBreadthCm: int = Field(default=15, ge=1, le=500)
    defaultHeightCm: int = Field(default=10, ge=1, le=500)
    pickupAddressId: str = ""
    pickupAddress: WarehouseAddress = WarehouseAddress()
    returnAddressId: str = ""
    returnSameAsPickup: bool = True
    returnAddress: WarehouseAddress = WarehouseAddress()

    _clean = field_validator("baseUrl", "username", "defaultCourierId", "defaultCourierName", "pickupAddressId", "returnAddressId", mode="before")(_strip)


class ShipOrderRequest(BaseModel):
    orderCode: str | None = None
    courierId: str = ""
    courierName: str = ""
    serviceType: Literal["Air", "Surface"] | None = None
    weightGrams: int | None = Field(default=None, ge=1, le=100000)
    lengthCm: int | None = Field(default=None, ge=1, le=500)
    breadthCm: int | None = Field(default=None, ge=1, le=500)
    heightCm: int | None = Field(default=None, ge=1, le=500)


class ManifestRequest(BaseModel):
    orderIds: list[str] = Field(min_length=1, max_length=50)


class ShippingChargesRequest(BaseModel):
    shipmentWeightKg: float = Field(default=0.5, gt=0, le=100)
    codValue: float = Field(default=0, ge=0)
    paymentType: Literal["0", "1"] = "0"  # 0 = COD, 1 = Prepaid
    fromZipcode: str = Field(pattern=r"^\d{6}$")
    toZipcode: str = Field(pattern=r"^\d{6}$")
