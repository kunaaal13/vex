import {
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query"
import { errorMessage } from "@vex/core/shared/errors"
import { isString, isUndefined } from "@vex/core/shared/guards"

import { toast } from "@/shared/ui/toast"

/** A cache entry a write changes before it lands; restored if the write fails. */
export interface OptimisticUpdate<TVariables, TCache> {
  queryKey: QueryKey
  update: (current: TCache | undefined, variables: TVariables) => TCache | undefined
}

/** A button on the success toast, such as Undo. */
export interface SuccessAction {
  label: string
  onClick: () => void
}

/** What `onMutate` hands to the error handler: the way back from an optimistic update. */
interface OptimisticResult {
  rollback: () => void
}

type Message<TData, TVariables> = string | ((data: TData, variables: TVariables) => string)

/** Options of `useActionMutation`; every toast except the error one is opt-in. */
export type ActionMutationOptions<TData, TVariables, TCache = unknown> = Omit<
  UseMutationOptions<TData, Error, TVariables, OptimisticResult>,
  "mutationFn" | "onMutate"
> & {
  mutationFn: (variables: TVariables) => Promise<TData>
  /** Shown while the write runs; only used with `successMessage`. */
  loadingMessage?: string
  /** Omit for inline controls (toggles, pickers): their new state is the confirmation. */
  successMessage?: Message<TData, TVariables>
  successDescription?: Message<TData, TVariables>
  /** A button on the success toast, such as Undo. */
  successAction?: (data: TData, variables: TVariables) => SuccessAction
  successDuration?: number
  errorMessage: string
  /** Applies the change to a cached read at once, and rolls it back if the write fails. */
  optimistic?: OptimisticUpdate<TVariables, TCache>
}

/** The error toast: what failed, then why. */
function failureToast(message: string, cause: unknown) {
  return { message, description: errorMessage(cause, "Try again.") }
}

function resolve<TData, TVariables>(
  message: Message<TData, TVariables>,
  data: TData,
  variables: TVariables,
) {
  return isString(message) ? message : message(data, variables)
}

/**
 * A user action: always an error toast on failure; a loading → success toast only when
 * `successMessage` is given; an optional optimistic cache update with rollback.
 */
export function useActionMutation<TData = unknown, TVariables = void, TCache = unknown>(
  options: ActionMutationOptions<TData, TVariables, TCache>,
) {
  const queryClient = useQueryClient()

  const {
    loadingMessage = "Saving…",
    successMessage,
    successDescription,
    successAction,
    successDuration,
    errorMessage: failureMessage,
    mutationFn,
    optimistic,
    onError,
    ...mutation
  } = options

  return useMutation<TData, Error, TVariables, OptimisticResult>({
    ...mutation,
    mutationFn: (variables) => {
      const pending = Promise.resolve().then(() => mutationFn(variables))

      if (isUndefined(successMessage)) {
        void pending.catch((cause: unknown) => {
          const { message, description } = failureToast(failureMessage, cause)

          toast.error(message, { description })
        })

        return pending
      }

      toast.promise(pending, {
        loading: loadingMessage,
        success: (data) => ({
          message: resolve(successMessage, data, variables),
          ...(successDescription && {
            description: resolve(successDescription, data, variables),
          }),
          ...(successAction && { action: successAction(data, variables) }),
          ...(!isUndefined(successDuration) && { duration: successDuration }),
        }),
        error: (cause: unknown) => failureToast(failureMessage, cause),
      })

      return pending
    },
    ...(optimistic && {
      onMutate: async (variables: TVariables): Promise<OptimisticResult> => {
        const { queryKey, update } = optimistic

        await queryClient.cancelQueries({ queryKey, exact: true })

        const previous = queryClient.getQueryData<TCache>(queryKey)

        queryClient.setQueryData<TCache>(queryKey, (current) => update(current, variables))

        return { rollback: () => queryClient.setQueryData(queryKey, previous) }
      },
    }),
    onError: (error, variables, result, context) => {
      result?.rollback()

      return onError?.(error, variables, result, context)
    },
  })
}
