// App configuration that may need editing by hand.

// ---- Atlas map ----------------------------------------------------------------------------------

// MapTiler API key for the Atlas satellite map (Satellite Hybrid: imagery with
// place names, borders and main roads). Free plan, no billing:
// https://cloud.maptiler.com/account/keys/ — restrict it to this site's domain there.
// Paste the key between the quotes. While it is empty (or if satellite tiles
// can't be loaded), Atlas uses the CARTO dark map below instead.
export const MAPTILER_API_KEY = 'D41faXBRLFL8BOOrTLi8';

// MapTiler map used for the satellite view:
//   'hybrid'    = Satellite Hybrid: imagery with MapTiler's own place names (white), borders and roads;
//   'satellite' = imagery only.
// Either way Atlas writes the birthplace names in orange.
export const MAPTILER_MAP_ID = 'hybrid';
// true: the satellite map is drawn from MapTiler's vector style (needs WebGL), so Atlas
// can hide the map's own name wherever it has a dot and write it in orange instead.
// false (or no WebGL): image tiles, where the map's names can't be hidden.
export const ATLAS_VECTOR_MAP = true;
// true: if satellite tiles fail, switch to the CARTO dark map below.
// false: stay on the satellite map and show the error (with its HTTP status) on the map.
export const ATLAS_CARTO_FALLBACK = false;

// CARTO Basemaps API key for the fallback dark map (Dark Matter).
// Free key, restricted to this site's domain in the CARTO Basemaps dashboard:
// https://carto.com/basemaps/apikey/ — replace the value between the quotes to change it.
// Without a key, CARTO draws an "API KEY REQUIRED" watermark on the tiles.
export const CARTO_BASEMAPS_KEY = 'cb1_5soh_1_981cfce0d0e7d5f2c57aa61f';

// Closest Atlas zoom (standard Leaflet scale: 0 = whole world, 11 ≈ a city).
// Applies to pinch, double tap, cluster taps and every automatic movement.
export const ATLAS_MAX_ZOOM = 11;

// ---- ChatGPT ------------------------------------------------------------------------------------

// The dedicated SquadLab conversation that "Copy & Open ChatGPT" opens after
// copying the prompt. Replace the URL here to use another conversation.
export const CHATGPT_CONVERSATION_URL = 'https://chatgpt.com/c/6ae3d8ff-62dc-83ed-afd4-efdd6ea75563';
