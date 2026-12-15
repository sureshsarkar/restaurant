import { ORDER_TYPE_LABELS } from '@rms/shared';

/** "Table 4" for dine-in, otherwise the kind of order ("Takeaway", "Counter", "Delivery"). */
export const placeLabel = (o) => (o.tableNumber != null ? `Table ${o.tableNumber}` : ORDER_TYPE_LABELS[o.orderType] || 'Order');
