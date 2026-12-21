// Copy this file to config.js and replace values with your own AWS deployment outputs.
window.RECALLX_CONFIG = {
  cognitoDomain: "https://YOUR_COGNITO_DOMAIN.auth.YOUR_REGION.amazoncognito.com",
  clientId: "YOUR_PUBLIC_COGNITO_APP_CLIENT_ID",
  redirectUri: window.location.origin,
  apiBase: "https://YOUR_API_ID.execute-api.YOUR_REGION.amazonaws.com"
};
