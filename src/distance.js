// Road distance from the studio using Google's Distance Matrix API.
// Falls back to straight-line distance if no server key is set or Google can't be reached.
const { haversineKm } = require('./rules');

async function distanceKm(lat, lng) {
  const studio = { lat: Number(process.env.STUDIO_LAT), lng: Number(process.env.STUDIO_LNG) };
  const key = process.env.GOOGLE_MAPS_SERVER_KEY;
  if (key) {
    try {
      const url = 'https://maps.googleapis.com/maps/api/distancematrix/json'
        + `?origins=${studio.lat},${studio.lng}&destinations=${lat},${lng}&mode=driving&key=${encodeURIComponent(key)}`;
      const res = await fetch(url);
      const data = await res.json();
      const el = data.rows && data.rows[0] && data.rows[0].elements && data.rows[0].elements[0];
      if (el && el.status === 'OK') return { km: Math.round(el.distance.value / 100) / 10, method: 'road' };
      console.warn('Distance Matrix gave no result:', data.status, el && el.status);
    } catch (e) {
      console.warn('Distance Matrix request failed:', e.message);
    }
  }
  return { km: Math.round(haversineKm(studio, { lat, lng }) * 10) / 10, method: 'straight-line' };
}

module.exports = { distanceKm };
