# XENORIZE MD - Vercel (website + admin panel)

Vercel par koi MongoDB / database nahi. `api/proxy.js` har request bot server ko bhejta hai,
data bot servers wale MongoDB mein hi rehta hai.

## Deploy
1. Is folder ko PRIVATE GitHub repo mein daalein (purani `api/[...path].js` file delete honi chahiye).
2. Vercel par import karein, Framework: "Other". Environment Variables ki zaroorat nahi.
3. Deploy. Agar pehle MONGODB_URI variable lagaya tha to hata sakte hain.

## Server IP / port badle
`api/proxy.js` mein upar `SERVERS` list edit karein.
