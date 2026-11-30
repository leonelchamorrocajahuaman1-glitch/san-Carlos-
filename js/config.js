// Public configuration. The publishable (anon) key is designed to be public:
// all data access is enforced by Row Level Security in the database.
// NEVER put the service_role key here or anywhere in the frontend.
window.SC_CONFIG = {
  supabaseUrl: '',
  supabaseKey: '',
  // Public URL of the store (used in WhatsApp product links). Leave empty to use the current address.
  siteUrl: ''
};
