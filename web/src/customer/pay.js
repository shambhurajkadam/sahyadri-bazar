import { callFn } from '../lib.js'

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = resolve
    s.onerror = () => reject(new Error('Could not load the payment window. Check your internet connection.'))
    document.body.appendChild(s)
  })
}

// Opens Razorpay Checkout (UPI only). Resolves with the server's verification
// result, or rejects with { dismissed: true } if the customer closes it.
export async function payForOrder(orderId) {
  const p = await callFn('create-payment', { order_id: orderId })
  await loadRazorpay()
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: p.key_id,
      order_id: p.razorpay_order_id,
      amount: p.amount_paise,
      currency: 'INR',
      name: 'SAHYADRI BAZAR',
      description: `Order ${p.order_number}`,
      prefill: p.prefill || {},
      theme: { color: '#0F3D2E' },
      // UPI only: Google Pay, PhonePe, Paytm and any UPI app. No cash on delivery.
      method: { upi: true, card: false, netbanking: false, wallet: false, emi: false, paylater: false },
      config: { display: { preferences: { show_default_blocks: true } } },
      handler: async (resp) => {
        try {
          const r = await callFn('verify-payment', {
            razorpay_order_id: resp.razorpay_order_id,
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_signature: resp.razorpay_signature,
          })
          resolve(r)
        } catch (e) { reject(e) }
      },
      modal: { ondismiss: () => reject(Object.assign(new Error('Payment window closed'), { dismissed: true })) },
    })
    rzp.on('payment.failed', (r) => reject(new Error(r?.error?.description || 'Payment failed. You can try again.')))
    rzp.open()
  })
}
