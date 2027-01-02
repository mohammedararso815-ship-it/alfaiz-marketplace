ALFAIZ E-COMMERCE GLOBAL MARKETPLACE (FULL-STACK EDITION)
=======================================================

1. REQUIREMENTS:
   - Install Node.js (https://nodejs.org)

2. FIRST-TIME SETUP:
   - Open the "server" folder.
   - Rename ".env.example" to ".env" and fill in your iyzico API keys and email SMTP details.
   - Click the folder address bar, type "cmd", and press Enter.
   - Run: npm install

3. START THE WEBSITE:
   - Inside the "server" terminal window, run: node server.js
   - Open Chrome and go to:
     * Storefront:      http://localhost:5000
     * Admin Dashboard: http://localhost:5000/admin.html (Default Passkey: ALFAIZ-ADMIN-2026)

4. DEPLOYING LIVE:
   - Host on Render, Railway, or a Turkish VPS with Node.js.
   - Add your .env variables in the host's Environment Variables settings.