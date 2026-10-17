// GramJS only needs util.inspect.custom (a symbol for pretty console output).
const inspect = Object.assign((x: unknown) => String(x), { custom: typeof Symbol === 'function' ? Symbol('inspect') : '@@inspect' })
export { inspect }
export default { inspect }
