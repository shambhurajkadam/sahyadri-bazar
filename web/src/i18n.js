// Customer-facing strings in Marathi (default), Hindi and English.
export const T = {
  mr: {
    tagline: 'घरपोच किराणा', deliverTo: 'डिलिव्हरी', chooseVillage: 'गाव निवडा', delivery: 'डिलिव्हरी', min: 'मिनिटे',
    search: 'तांदूळ, डाळ, तेल शोधा…', categories: 'विभाग', featured: 'खास उत्पादने', frequent: 'नेहमी घेतलेले',
    recent: 'अलीकडे पाहिलेले', recommended: 'तुमच्यासाठी', add: 'जोडा', outOfStock: 'संपले', viewCart: 'कार्ट पहा',
    items: 'वस्तू', home: 'मुख्य', cart: 'कार्ट', orders: 'ऑर्डर', account: 'खाते', wishlist: 'आवडते',
    open: 'सुरू', closesAt: 'बंद होणार', opensAt: 'उघडणार', login: 'लॉगिन', logout: 'लॉगआउट',
    checkout: 'चेकआउट', address: 'पत्ता', addAddress: 'नवीन पत्ता', coupon: 'कूपन कोड', apply: 'लागू करा',
    bill: 'बिल तपशील', itemTotal: 'वस्तूंची MRP', productDiscount: 'उत्पादन सूट', couponDiscount: 'कूपन सूट',
    deliveryCharge: 'डिलिव्हरी शुल्क', toPay: 'एकूण भरावे', payNow: 'UPI ने पैसे भरा', onlineOnly: 'फक्त ऑनलाइन पेमेंट · Razorpay द्वारे सुरक्षित',
    reorder: 'पुन्हा ऑर्डर', invoice: 'बिल डाउनलोड', cancel: 'ऑर्डर रद्द करा', support: 'मदत', empty: 'कार्ट रिकामे आहे',
    startShopping: 'खरेदी सुरू करा', noOrders: 'अजून ऑर्डर नाहीत', all: 'सर्व',
  },
  hi: {
    tagline: 'घर पहुँच किराना', deliverTo: 'डिलीवरी', chooseVillage: 'गाँव चुनें', delivery: 'डिलीवरी', min: 'मिनट',
    search: 'चावल, दाल, तेल खोजें…', categories: 'श्रेणियाँ', featured: 'खास उत्पाद', frequent: 'अक्सर खरीदे',
    recent: 'हाल में देखे', recommended: 'आपके लिए', add: 'जोड़ें', outOfStock: 'खत्म', viewCart: 'कार्ट देखें',
    items: 'आइटम', home: 'होम', cart: 'कार्ट', orders: 'ऑर्डर', account: 'खाता', wishlist: 'पसंदीदा',
    open: 'खुला', closesAt: 'बंद होगा', opensAt: 'खुलेगा', login: 'लॉगिन', logout: 'लॉगआउट',
    checkout: 'चेकआउट', address: 'पता', addAddress: 'नया पता', coupon: 'कूपन कोड', apply: 'लागू करें',
    bill: 'बिल विवरण', itemTotal: 'आइटम MRP', productDiscount: 'उत्पाद छूट', couponDiscount: 'कूपन छूट',
    deliveryCharge: 'डिलीवरी शुल्क', toPay: 'कुल देय', payNow: 'UPI से भुगतान करें', onlineOnly: 'केवल ऑनलाइन भुगतान · Razorpay द्वारा सुरक्षित',
    reorder: 'फिर से ऑर्डर', invoice: 'बिल डाउनलोड', cancel: 'ऑर्डर रद्द करें', support: 'सहायता', empty: 'कार्ट खाली है',
    startShopping: 'खरीदारी शुरू करें', noOrders: 'अभी कोई ऑर्डर नहीं', all: 'सभी',
  },
  en: {
    tagline: 'Groceries delivered home', deliverTo: 'Deliver to', chooseVillage: 'Choose village', delivery: 'Delivery', min: 'min',
    search: 'Search rice, dal, oil…', categories: 'Categories', featured: 'Featured', frequent: 'Frequently bought',
    recent: 'Recently viewed', recommended: 'Recommended for you', add: 'ADD', outOfStock: 'Out of stock', viewCart: 'View cart',
    items: 'items', home: 'Home', cart: 'Cart', orders: 'Orders', account: 'Account', wishlist: 'Wishlist',
    open: 'Open', closesAt: 'closes', opensAt: 'opens', login: 'Log in', logout: 'Log out',
    checkout: 'Checkout', address: 'Address', addAddress: 'Add new address', coupon: 'Coupon code', apply: 'Apply',
    bill: 'Bill details', itemTotal: 'Item total (MRP)', productDiscount: 'Product discount', couponDiscount: 'Coupon discount',
    deliveryCharge: 'Delivery charge', toPay: 'To pay', payNow: 'Pay with UPI', onlineOnly: 'Online payment only · secured by Razorpay',
    reorder: 'Reorder', invoice: 'Download invoice', cancel: 'Cancel order', support: 'Help', empty: 'Your cart is empty',
    startShopping: 'Start shopping', noOrders: 'No orders yet', all: 'All',
  },
}

export const nameIn = (obj, lang, base = 'name') => (obj && (obj[`${base}_${lang}`] || obj[`${base}_en`])) || ''
