import { routeHash, type Room, type Route } from '../src/model'
export { publicBase } from '../src/service'

export function visit(room: Room | null, target: Omit<Route, 'cid'>) {
  if (!room) {
    location.assign('?lens=public-compiler' + routeHash({ cid: 'compiler', ...target }))
  } else if (target.place) room.go(target.place)
  else room.navigate(target.stage, target.term)
}
