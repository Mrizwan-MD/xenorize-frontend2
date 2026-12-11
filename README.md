# XENORIZE MD - Vercel (website + admin panel)

Vercel par koi MongoDB / database nahi. `api/proxy.js` har request bot server ko bhejta hai,
data bot servers wale MongoDB mein hi rehta hai.

## Deploy
1. Is folder ko PRIVATE GitHub repo mein daalein (purani `api/[...path].js` file delete honi chahiye).
2. Vercel par import karein, Framework: "Other". Environment Variables ki zaroorat nahi.
3. Deploy. Agar pehle MONGODB_URI variable lagaya tha to hata sakte hain.

## Server IP / port badle
`api/proxy.js` mein upar `SERVERS` list edit karein.

## Report page (admin panel)
`public/admin.html` has the **Report** page (passcode `XENORMD` on the console home, then the Report button). It needs NO change in `api/proxy.js`:
`/api/sessions/<server>/<number>/report` and `/api/sessions/<server>/report-check` are forwarded to the bot server like every other session call.
The bot servers must run the updated code (`.opt-in`, `.opt-off`, `.report`, `.reportblock`, `.reportall`, `.reportblockall`).
