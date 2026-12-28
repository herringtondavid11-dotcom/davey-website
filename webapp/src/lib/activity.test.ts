import { describe, expect, it } from 'vitest'
import { describeAgent, locationFromHeaders } from './activity'

describe('login activity labels', () => {
  it('names the browser and device from the user agent', () => {
    expect(describeAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/156.0.0.0 Safari/537.36')).toBe('Chrome on Mac')
    expect(describeAgent('Davey/1.0 CFNetwork Darwin iPhone')).toBe('Davey app on iPhone')
    expect(describeAgent('Davey/5 CFNetwork/3896.200.61 Darwin/27.2.0')).toBe('Davey app on iPhone')
  })
  it('builds an approximate location from request headers only', () => {
    expect(locationFromHeaders({ city: 'Phoenix', region: 'AZ', country: 'US' })).toBe('Phoenix, AZ, US')
    expect(locationFromHeaders({ country: 'US' })).toBe('US')
    expect(locationFromHeaders({ country: 'XX' })).toBeUndefined()
  })
})
