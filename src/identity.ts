// Build-time identity. The reference account is only used by the sample and tests.
declare const OC_IDENTITY: { login: string; id: number; domain: string; host: string }
export const owner =
  typeof OC_IDENTITY === 'undefined'
    ? { login: 'sycu8', id: 74501360, domain: 'orangecloud.vn', host: 'code.orangecloud.vn' }
    : OC_IDENTITY
export const ownsRepo = (name: string) =>
  typeof name === 'string' &&
  name.toLowerCase().startsWith(owner.login + '/') &&
  /^[\w-]+\/[\w.-]{1,100}$/.test(name)
