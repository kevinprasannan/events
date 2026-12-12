// File uploads (owner, 26 Nov 2026): the size per upload area is set by MP4 admin (Admin → Settings → File uploads), so the upload
// screens read it instead of a fixed "5 MB" text. Falls back to the old sizes until it loads.
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export type UploadArea = 'pictures' | 'travellers' | 'visa' | 'payments' | 'kyc' | 'tickets' | 'import' | 'ocr'
export type UploadLimits = { mb: Record<string, number>; perHour: number; perDay: number; storageMb: number; usedBytes: number; checkPdf: boolean; cleanPhotos: boolean }

const FALLBACK: Record<UploadArea, number> = { pictures: 5, travellers: 8, visa: 8, payments: 8, kyc: 5, tickets: 5, import: 5, ocr: 6 }

export function useUploadLimits() {
  return useQuery({ queryKey: ['upload-limits'], queryFn: () => api.get<UploadLimits>('/uploads/limits'), staleTime: 5 * 60_000, retry: false })
}

/** The largest file (MB) for one upload area. */
export function useUploadMb(area: UploadArea): number {
  const q = useUploadLimits()
  return q.data?.mb?.[area] ?? FALLBACK[area]
}
