# SVG Template Editor

This workspace contains two separate projects:

- `frontend` — React-based SVG editor built with Vite
- `backend` — raw Node.js server for saving and listing generated files

## Setup

### Frontend

1. `cd frontend`
2. `npm install`
3. `npm run dev`

### Backend

1. `cd backend`
2. `npm install`
3. Set MySQL environment variables for cloud connection:
   - `DB_HOST`
   - `DB_USER`
   - `DB_PASSWORD`
   - `DB_NAME`
   - `DB_PORT` (optional, default `3306`)
4. `npm start`

If MySQL config is not provided, the backend will still run and keep files on disk in `backend/generated`.

## Usage

1. Open the frontend in your browser.
2. Upload an SVG containing `{{name}}`, `{{title}}`, and `{{description}}` placeholders.
3. Edit the fields and download the modified SVG.
4. Generated files are sent to the backend and can be listed with `GET /files`.
