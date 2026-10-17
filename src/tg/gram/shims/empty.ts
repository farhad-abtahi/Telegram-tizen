// Node built-ins GramJS imports but never uses in a browser (fs, net, socks, node-localstorage).
const empty: Record<string, unknown> = {}
export default empty
export const LocalStorage = function LocalStorage() {}
