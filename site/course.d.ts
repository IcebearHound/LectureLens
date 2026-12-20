declare module 'virtual:teaching-texts' {
  const data: { chapters: import('./catalog').Chapter[]; terms: import('../src/model').Term[] }
  export default data
}
