import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { CurrentPath } from './CurrentPath'
import { GoTo } from './GoTo'

/** Renders the whole app at `path`, with the real routes and AuthProvider. Mock fetch first (fakeApi). */
/** `goTo` adds test buttons named "go <path>" that navigate without remounting the app. */
export function renderApp(path: string, goTo: string[] = []) {
  const user = userEvent.setup()
  const result = render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <CurrentPath />
      <GoTo paths={goTo} />
    </MemoryRouter>,
  )
  return { user, ...result }
}
