// What each kind of property starts with. Change these lists to suit your business.
export const PAYMENT_MODES = ['UPI', 'Cash', 'Card', 'Bank transfer'];
export const APP_FEE = { pg: 1499, hotel: 2999, apt: 1999 };
export const APP_FEE_DUE_DAY = 10;

export const CATALOG = {
  pg: {
    roomTypes: [['Single sharing', 1, 11000], ['Two sharing', 2, 8500], ['Three sharing', 3, 7000]],
    complaintCategories: ['Plumbing', 'Electrical', 'Wi-Fi', 'Food and mess', 'Laundry', 'Cleaning', 'Furniture', 'Other'],
    sharedPlaces: ['Kitchen', 'Laundry', 'Terrace', 'Study room'],
    expenseCategories: ['Salaries', 'Groceries', 'Electricity', 'Water', 'Internet', 'Repairs', 'Other'],
  },
  hotel: {
    roomTypes: [['Single room', 1, 2200], ['Double room', 2, 3200], ['Triple room', 3, 4200]],
    complaintCategories: ['AC and heating', 'Plumbing', 'TV and Wi-Fi', 'Lights and power', 'Housekeeping', 'Door and key', 'Noise', 'Other'],
    sharedPlaces: ['Lobby', 'Restaurant', 'Pool', 'Banquet hall'],
    expenseCategories: ['Salaries', 'Electricity', 'Booking commission', 'Room supplies', 'Laundry', 'Repairs', 'Other'],
  },
  apt: {
    roomTypes: [['1 BHK', 1, 14000], ['2 BHK', 2, 22000], ['3 BHK', 3, 31000]],
    complaintCategories: ['Plumbing', 'Electrical', 'Lift', 'Water supply', 'Security', 'Parking', 'Cleaning', 'Other'],
    sharedPlaces: ['Lift A', 'Lift B', 'Water tank', 'Car park'],
    expenseCategories: ['Security', 'Electricity', 'Cleaning', 'Water', 'Lift maintenance', 'Repairs', 'Other'],
  },
};

export const DEFAULT_MESSAGE = 'Hello {name}, {amount} for {room} is due on {date}. Please pay to avoid delay.';
export const roomName = (type, number) => `${type === 'apt' ? 'Flat' : 'Room'} ${number}`;
export const placeName = (type, number, label) => roomName(type, number) + (label ? `, bed ${label}` : '');
export const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
