import './lib/dateFormat' // one date / time format everywhere: 28 Nov 2026, 14:30 (must load first)
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { DialogHost, ToastHost } from './components/Dialogs'
import { ApiError } from './lib/api'
import { BrandSync } from './lib/brand'
import './index.css'
import './components/InstallApp' // catch the browser's install prompt early

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Don't retry auth or permission errors.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrandSync />
      <App />
      <DialogHost />
      <ToastHost />
    </QueryClientProvider>
  </StrictMode>,
)
