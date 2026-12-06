import { FormAlert } from './forms/FormAlert'
import { Button } from './ui/Button'

/** Shown when a page's data could not be loaded, with a Retry button. */
export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="mt-6 space-y-3">
      <FormAlert>{message}</FormAlert>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  )
}
