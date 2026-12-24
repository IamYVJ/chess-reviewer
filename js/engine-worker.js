// Starts a Stockfish build whose .wasm file the page has already downloaded.
// The engine's own script fetches that file by address; here it is handed the
// downloaded one instead, so nothing is loaded twice.
onmessage = ({ data }) => {
  onmessage = null; // the engine's script sets its own
  self.fetch = async () => new Response(data.wasm, { headers: { 'content-type': 'application/wasm' } });
  importScripts(data.script);
};
