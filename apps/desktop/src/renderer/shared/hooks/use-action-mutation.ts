import {
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { describeFailure, SessionExpiredError } from "@vex/core/shared/failure"
import { isString, isUndefined } from "@vex/core/shared/guards"

import { returnTo, signInRoute } from "@/shared/lib/return-to"
import { LASTING_TOAST, toast } from "@/shared/ui/toast"

/** A cache entry a write changes before it lands; restored on failure only if still current. */
export interface OptimisticUpdate<TVariables, TCache> {
  queryKey: QueryKey
  update: (current: TCache | undefined, variables: TVariables) => TCache | undefined
}

/** A button on the success toast, such as Undo. */
export interface SuccessAction {
  label: string
  onClick: () => void
}

/** What `onMutate` hands to the success and error handlers. */
interface OptimisticResult {
  settle: (failed: boolean) => void
}

interface OptimisticBatch {
  pending: number
  failed: boolean
  saved: boolean
  revision: number
  restore(): void
}

// Share a confirmed baseline across overlapping edits to this exact cache entry.
const optimisticBatches = new WeakMap<object, OptimisticBatch>()

type Message<TData, TVariables> = string | ((data: TData, variables: TVariables) => string)

/** An error toast's parts: the caller's title, then the app's words and the one action. */
interface FailureBody {
  message: string
  description?: string
  action?: { label: string; onClick: () => void }
}

/** The error toast: what failed, the app's words for why, and the one action that can help. */
function failureToast(title: string, cause: unknown, signIn: (path: string) => void): FailureBody {
  const failure = describeFailure(cause, title)
  const body: FailureBody = { message: title }

  // The title already carries the caller's words when the failure added none of its own.
  if (failure.message !== title) body.description = failure.message

  if (failure.signIn) {
    const path = cause instanceof SessionExpiredError ? cause.returnTo : returnTo()

    body.action = { label: "Sign in", onClick: () => signIn(path) }
  }

  return body
}

/** Sonner's options for a failure toast. */
type FailureOptions = Omit<FailureBody, "message"> & { duration: number }

/**
 * Sonner's options for a failure body. A failure stays until dismissed: the toast is often the
 * only copy of what went wrong, and it may carry the one action that fixes it.
 */
function toastOptions(body: FailureBody): FailureOptions {
  const options: FailureOptions = { duration: LASTING_TOAST }

  if (body.description) options.description = body.description

  if (body.action) options.action = body.action

  return options
}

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
  /** Applies the change at once and rolls it back on failure only if nothing newer wrote it. */
  optimistic?: OptimisticUpdate<TVariables, TCache>
}

function resolve<TData, TVariables>(
  message: Message<TData, TVariables>,
  data: TData,
  variables: TVariables,
) {
  return isString(message) ? message : message(data, variables)
}

/**
 * A user action: always an error toast on failure, a loading → success toast only when
 * `successMessage` is given, and an optional optimistic cache update with rollback.
 */
export function useActionMutation<TData = unknown, TVariables = void, TCache = unknown>(
  options: ActionMutationOptions<TData, TVariables, TCache>,
) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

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
    onSuccess,
    ...mutation
  } = options

  const signIn = (path: string) => void navigate(signInRoute(path))

  return useMutation<TData, Error, TVariables, OptimisticResult>({
    ...mutation,
    mutationFn: (variables) => {
      const pending = Promise.resolve().then(() => mutationFn(variables))

      if (isUndefined(successMessage)) {
        void pending.catch((cause: unknown) => {
          const body = failureToast(failureMessage, cause, signIn)

          toast.error(body.message, toastOptions(body))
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
          // A toast with an action (Undo) waits for the reader unless the caller sets a time.
          ...(successAction && { duration: successDuration ?? LASTING_TOAST }),
          ...(!successAction && !isUndefined(successDuration) && { duration: successDuration }),
        }),
        error: (cause: unknown) => {
          const body = failureToast(failureMessage, cause, signIn)

          return { message: body.message, ...toastOptions(body) }
        },
      })

      return pending
    },
    ...(optimistic && {
      onMutate: async (variables: TVariables): Promise<OptimisticResult> => {
        const { queryKey, update } = optimistic
        const target = { queryKey, exact: true }

        await queryClient.cancelQueries(target)

        const previous = queryClient.getQueryData<TCache>(queryKey)
        const next = update(previous, variables)

        if (isUndefined(next)) return { settle: () => undefined }

        const cache = queryClient.getQueryCache()
        const query = cache.build(queryClient, queryClient.defaultQueryOptions({ queryKey }))
        const active = optimisticBatches.get(query)
        const batch: OptimisticBatch =
          active?.revision === query.state.dataUpdateCount
            ? active
            : {
                pending: 0,
                failed: false,
                saved: false,
                revision: query.state.dataUpdateCount,
                restore: () => {
                  // setQueryData(undefined) cannot clear a query without detaching observers.
                  if (isUndefined(previous)) void queryClient.resetQueries(target)
                  else queryClient.setQueryData<TCache>(queryKey, () => previous)
                },
              }

        batch.pending += 1
        batch.revision = query.state.dataUpdateCount + 1
        optimisticBatches.set(query, batch)
        queryClient.setQueryData<TCache>(queryKey, () => next)

        let settled = false

        return {
          settle: (failed) => {
            if (settled) return

            settled = true
            batch.failed ||= failed
            batch.saved ||= !failed
            batch.pending -= 1

            if (batch.pending > 0) return

            if (optimisticBatches.get(query) === batch) optimisticBatches.delete(query)

            if (!batch.failed) return

            const current = cache.get(query.queryHash)

            if (!current) return

            if (current !== query || current.state.dataUpdateCount !== batch.revision) {
              // Reconcile on the next normal refresh without interrupting a newer write.
              void queryClient.invalidateQueries({ ...target, refetchType: "none" })
            } else if (!batch.saved) {
              batch.restore()
            } else {
              // Some edits committed. A fresh read resolves their combined effect.
              void queryClient.invalidateQueries(target)
            }
          },
        }
      },
    }),
    onSuccess: (data, variables, result, context) => {
      result?.settle(false)

      return onSuccess?.(data, variables, result, context)
    },
    onError: (error, variables, result, context) => {
      result?.settle(true)

      return onError?.(error, variables, result, context)
    },
  })
}
