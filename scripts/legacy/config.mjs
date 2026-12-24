// config.xml for Tizen 2.3 / 2.4 / 3.0, made from public/config.xml (which stays as it is for Tizen 4.0+).
export function legacyConfig(xml) {
  const swap = (from, to) => {
    if (!xml.includes(from)) throw new Error('config.xml changed, scripts/legacy/config.mjs must follow: ' + from)
    xml = xml.replace(from, to)
  }
  // 4.0 is what kept the app off older TVs
  swap('required_version="4.0"', 'required_version="2.3"')
  // An older installer can refuse a whole app over a privilege it does not know. This one is not in the 2.3 list;
  // filesystem.read / .write (2.3) cover the Downloads folder there.
  swap('  <tizen:privilege name="http://tizen.org/privilege/mediastorage"/>\n', '')
  // spelled out for old engines: "*" alone does not have to include the WebSocket Telegram runs on
  swap("default-src * 'unsafe-inline'", "default-src * ws: wss: 'unsafe-inline'")
  return xml
}
