// Only optional display settings and short-lived export handles belong here.
// Even accessing window.localStorage can throw when site data is disabled.
function optionalStorage(area: 'localStorage' | 'sessionStorage') {
  const temporary = new Map<string, string | null>()
  return {
    get(key: string) {
      if (temporary.has(key)) return temporary.get(key) ?? null
      try {
        return window[area].getItem(key)
      } catch {
        return null
      }
    },
    set(key: string, value: string | null) {
      try {
        if (value === null) window[area].removeItem(key)
        else window[area].setItem(key, value)
        temporary.delete(key)
      } catch {
        temporary.set(key, value)
      }
    },
  }
}

export const preferences = optionalStorage('localStorage')
export const tab = optionalStorage('sessionStorage')
