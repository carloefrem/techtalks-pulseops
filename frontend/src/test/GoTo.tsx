import { useNavigate } from 'react-router-dom'

/** Test-only buttons that navigate in place, like following an in-app link to another record. */
export function GoTo({ paths }: { paths: string[] }) {
  const navigate = useNavigate()
  return (
    <>
      {paths.map((path) => (
        <button key={path} type="button" onClick={() => navigate(path)}>
          go {path}
        </button>
      ))}
    </>
  )
}
