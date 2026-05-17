const NodeGeocoder = require('node-geocoder');

const mockGeocoder = {
  geocode: async (_address) => [
    {
      latitude: 42.3601,
      longitude: -71.0589,
      formattedAddress: 'Boston, MA 02111, USA',
      streetName: 'Demo St',
      city: 'Boston',
      state: 'MA',
      stateCode: 'MA',
      zipcode: '02111',
      country: 'US',
      countryCode: 'US',
    },
  ],
};

// Test, seed import, or explicit opt-out — avoid paid/geocoding API calls
const useMockGeocoder =
  process.env.NODE_ENV === 'test' ||
  process.env.GEOCODER_MOCK === 'true' ||
  process.env.GEOCODER_MOCK === '1';

if (useMockGeocoder) {
  module.exports = mockGeocoder;
} else {
  const options = {
    provider: process.env.GEOCODER_PROVIDER,
    httpAdapter: 'https',
    apiKey: process.env.GEOCODER_API_KEY,
    formatter: null,
  };

  module.exports = NodeGeocoder(options);
}
