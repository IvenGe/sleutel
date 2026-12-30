// Whether the model of a reply can see pictures, and which pictures Claude takes as they are (design device-control 4.3,
// 4.5): only a model that sees pictures is offered the screen of a paired device. Pure: it is handed what it reads.

// The services Sleutel knows, as a whole. OpenRouter says it per model in its catalog (core/providers.js fromCatalog
// keeps it as pictures on the model the person took); a service added by its address and the local model have the
// person's own switch, This model can see pictures, off until it is turned on (pictures on the provider's description).
const BY_SERVICE = { anthropic: true, openai: true, gemini: true, deepseek: false };
// prov: the service's id; model: the model as the page keeps it ({ id, name, pictures }) or its id; provider: the
// service's description (core/providers.js PROVIDERS[prov]). A model the page knows nothing of sees no pictures.
export function seesPictures(prov, model, provider) {
  if (Object.hasOwn(BY_SERVICE, prov)) return BY_SERVICE[prov];
  if (!provider) return false;
  if (provider.catalog) return !!model && typeof model === 'object' && model.pictures === true;
  return provider.pictures === true;
}

// A picture fits what Claude takes as it is when each side, padded to a multiple of 28, is at most 1568 pixels and it
// costs at most 1568 visual tokens of ceil(w/28) * ceil(h/28) (claude-api shared/vision-coordinates.md:9-12, the
// standard tier; the models of the high-resolution tier take more, so a picture that fits this fits every Claude model).
// Claude's computer toolset refuses a screenshot over the limits instead of resizing it (vision-coordinates.md:44), and
// with the screen tool a resized picture would put every coordinate the model gives off: so the page sends a Claude
// model only pictures that fit, as the device makes them (design 4.4: 1456 pixels and 1568 tokens). The other services
// resize what they get themselves.
const EDGE = 1568, TOKENS = 1568, tiles = n => Math.ceil(n / 28);
export function pictureFits(prov, w, h) {
  if (prov !== 'anthropic') return true;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) return false;
  return tiles(w) * 28 <= EDGE && tiles(h) * 28 <= EDGE && tiles(w) * tiles(h) <= TOKENS;
}
