// RecallX's existing AWS public app settings recovered from the original frontend.
// These values are identifiers/endpoints, not passwords or secret keys.
// Keep config.js local/ignored; do not add access tokens or AWS credentials here.
window.RECALLX_CONFIG = {
  cognitoDomain: "https://ap-south-1wabtq4ydy.auth.ap-south-1.amazoncognito.com",
  clientId: "7jdm94cpgifht2vms9kupbe0ld",
  // Must exactly match a callback URL allowed in the Cognito app client.
  redirectUri: window.location.origin,
  apiBase: "https://vpmsr6ki33.execute-api.ap-south-1.amazonaws.com"
};
