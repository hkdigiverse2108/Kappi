// Converts raw Selloship / courier status codes into clean labels for Admin & Customer UI.
export const formatCarrierStage = (rawStatus) => {
  if (!rawStatus) return '';
  const compact = String(rawStatus).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const labels = {
    MANIFESTED: 'Waybill Ready (Manifested)',
    PROCESSING: 'Processing Shipment',
    READYTOSHIP: 'Ready to Ship',
    PICKUPSCHEDULED: 'Pickup Scheduled',
    PICKUPPENDING: 'Pickup Pending',
    OUTFORPICKUP: 'Out for Pickup',
    PICKUPS: 'Pickup Scheduled',
    PICKUP: 'Pickup Scheduled',
    PICKEDUP: 'Picked Up',
    INTRANSIT: 'In Transit',
    TRANSIT: 'In Transit',
    DISPATCHED: 'Dispatched',
    SHIPPED: 'Shipped',
    OUTFORDELIVERY: 'Out for Delivery',
    OFD: 'Out for Delivery',
    UNDELIVERED: 'Delivery Attempted (NDR)',
    NDR: 'Delivery Attempted (NDR)',
    NDRPENDING: 'Delivery Attempted (NDR)',
    DELIVERED: 'Delivered',
    RTO: 'RTO Initiated',
    RTOINITIATED: 'RTO Initiated',
    RTOINTRANSIT: 'RTO In Transit',
    RTODELIVERED: 'RTO Delivered',
    RETURNRECEIVED: 'Return Received',
    CANCEL: 'Cancelled',
    CANCELLED: 'Cancelled',
    CANCELED: 'Cancelled',
    ORDERCANCELLED: 'Cancelled',
    PICKUPCANCELLED: 'Pickup Cancelled',
    RVPCREATED: 'Reverse Pickup Scheduled',
  };
  return labels[compact] || String(rawStatus).replace(/_/g, ' ');
};
