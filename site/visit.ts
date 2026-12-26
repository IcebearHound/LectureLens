import { routeHash, type Room, type Route } from '../src/model'
import { hosted } from '../src/service'

export const publicBase = hosted ? './' : 'https://icebearhound.github.io/LectureLens/'

export function visit(room: Room | null, target: Omit<Route, 'cid'>) {
  if (!room) {
    location.assign(publicBase + '?lens=public-compiler' + routeHash({ cid: 'compiler', ...target }))
  } else if (target.place) room.go(target.place)
  else room.navigate(target.stage, target.term)
}
