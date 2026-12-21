# Screens waiting for a backend

These screens are designed and worked on sample data, but the backend does not serve them yet, so the app
shows "Coming soon" in their place (see `../Soon.tsx`). They are kept here, out of the build, until each one
is connected. Moving a screen back to `../` and adding its calls to `../../api/http.ts` brings it live.
