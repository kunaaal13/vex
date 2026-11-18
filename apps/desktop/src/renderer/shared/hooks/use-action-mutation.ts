import {
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { describeFailure } from "@vex/core/shared/failure"
import { isString, isUndefined } from "@vex/core/shared/guards"

import { useLatest } from "@/shared/hooks/use-latest"
import { returnTo } from "@/shared/lib/return-to"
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

/** The ways out of a failed write; the failing one is offered only when it would help. */
interface FailureWays {
  /** Runs this write again with the values that failed. */
  retry: () => void
  signIn: () => void
}

/** An error toast's parts: the caller's title, then the app's words and the one action. */
interface FailureBody {
  message: string
  description?: string
  action?: { label: string; onClick: () => void }
}

/** The error toast: what failed, the app's words for why, and the one action that can help. */
function failureToast(title: string, cause: unknown, ways: FailureWays): FailureBody {
  const failure = describeFailure(cause, title)
  const body: FailureBody = { message: title }

  // The title already carries the caller's words when the failure added none of its own.
  if (failure.message !== title) body.description = failure.message

  if (failure.signIn) body.action = { label: "Sign in", onClick: ways.signIn }
  else if (failure.retry) body.action = { label: "Try again", onClick: ways.retry }

  return body
}

/** Sonner's options for a failure body; a body without an action or description passes only one. */
function toastOptions(body: FailureBody): Omit<FailureBody, "message"> {
  const options: Omit<FailureBody, "message"> = {}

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
  /** Applies the change to a cached read at once, and rolls it back if the write fails. */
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
 * A user action: always an error toast on failure — what failed, why in the app's words, and a
 * retry that runs the same write again — a loading → success toast only when `successMessage` is
 * given; an optional optimistic cache update with rollback.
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
    ...mutation
  } = options

  const signIn = () => void navigate({ to: "/sign-in", search: { redirect: returnTo() } })

  const write = useMutation<TData, Error, TVariables, OptimisticResult>({
    ...mutation,
    mutationFn: (variables) => {
      const ways: FailureWays = { retry: () => latest.current?.mutate(variables), signIn }
      const pending = Promise.resolve().then(() => mutationFn(variables))

      if (isUndefined(successMessage)) {
        void pending.catch((cause: unknown) => {
          const body = failureToast(failureMessage, cause, ways)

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
          ...(!isUndefined(successDuration) && { duration: successDuration }),
        }),
        error: (cause: unknown) => {
          const body = failureToast(failureMessage, cause, ways)

          return { message: body.message, ...toastOptions(body) }
        },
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

  const latest = useLatest(write)

  return write
}
