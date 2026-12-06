export const trustedOriginsValues = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'https://localhost:8443',
  // Docker dev stack reachable as https://sysyah.local:8443 (nginx maps 8443 → app).
  'https://sysyah.local:8443',
  'https://syasyahsamaj.com',
  'http://syasyahsamaj.com',
  'capacitor://localhost', // iOS mobile app
  'tauri://localhost', // Tauri desktop app (macOS/iOS)
  'http://tauri.localhost', // Tauri desktop app (Windows/Linux)
  'http://localhost',
  'https://events-theta-three.vercel.app',
]
