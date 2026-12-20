import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppProvider, useApp } from './store.jsx'
import { Spinner, Toast } from './ui.jsx'
import CustomerLayout from './customer/Layout.jsx'
import Home from './customer/Home.jsx'
import Category from './customer/Category.jsx'
import Search from './customer/Search.jsx'
import Cart from './customer/Cart.jsx'
import Orders from './customer/Orders.jsx'
import OrderDetail from './customer/OrderDetail.jsx'
import Account from './customer/Account.jsx'
import Wishlist from './customer/Wishlist.jsx'
import Support from './customer/Support.jsx'
import Login from './customer/Login.jsx'
const Invoice = lazy(() => import('./Invoice.jsx'))
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'))
const DeliveryApp = lazy(() => import('./delivery/DeliveryApp.jsx'))

function RequireRole({ roles, children }) {
  const { user, profile, authReady } = useApp()
  const loc = useLocation()
  if (!authReady || (user && !profile)) return <Spinner />
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  if (roles && !roles.includes(profile.role)) {
    return (
      <div className="empty">
        <h2>No access</h2>
        <p>This area is for SAHYADRI BAZAR staff. Ask the owner to give your account access.</p>
        <a className="btn" href="#/">Go to shop</a>
      </div>
    )
  }
  return children
}

// Staff and delivery accounts land on their own area after login
function RoleHome() {
  const { profile } = useApp()
  if (profile && ['owner', 'manager', 'staff'].includes(profile.role)) return <Navigate to="/admin" replace />
  if (profile?.role === 'delivery') return <Navigate to="/delivery" replace />
  return <Home />
}

export default function App() {
  return (
    <AppProvider>
      <HashRouter>
        <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/invoice/:orderId" element={<RequireRole><Invoice /></RequireRole>} />
          <Route path="/admin/*" element={<RequireRole roles={['owner', 'manager', 'staff']}><AdminApp /></RequireRole>} />
          <Route path="/delivery/*" element={<RequireRole roles={['delivery']}><DeliveryApp /></RequireRole>} />
          <Route element={<CustomerLayout />}>
            <Route path="/" element={<RoleHome />} />
            <Route path="/shop" element={<Home />} />
            <Route path="/c/:slug" element={<Category />} />
            <Route path="/search" element={<Search />} />
            <Route path="/cart" element={<Cart />} />
            <Route path="/orders" element={<RequireRole><Orders /></RequireRole>} />
            <Route path="/orders/:id" element={<RequireRole><OrderDetail /></RequireRole>} />
            <Route path="/account" element={<RequireRole><Account /></RequireRole>} />
            <Route path="/wishlist" element={<RequireRole><Wishlist /></RequireRole>} />
            <Route path="/support" element={<RequireRole><Support /></RequireRole>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        <Toast />
      </HashRouter>
    </AppProvider>
  )
}
