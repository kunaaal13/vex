import { errorMessage } from "@kriyabot/shared/errors"
import { useMutation, type UseMutationOptions } from "@tanstack/react-query"

import { toast } from "@/shared/ui/toast"

/** Tracks user actions with one loading → success/error toast, including cache reconciliation. */
export function useActionMutation<TData = unknown, TVariables = void>(
  options: Omit<UseMutationOptions<TData, Error, TVariables>, "mutationFn"> & {
    mutationFn: (variables: TVariables) => Promise<TData>
    loadingMessage?: string
    successMessage?: string | ((data: TData) => string)
    errorMessage: string
  },
) {
  const {
    loadingMessage = "Saving…",
    successMessage = "Saved",
    errorMessage: failureMessage,
    mutationFn,
    ...mutation
  } = options

  return useMutation({
    ...mutation,
    mutationFn: (variables: TVariables) => {
      const pending = Promise.resolve().then(() => mutationFn(variables))

      toast.promise(pending, {
        loading: loadingMessage,
        success: successMessage,
        error: (cause: unknown) => ({
          message: failureMessage,
          description: errorMessage(cause, "Try again."),
        }),
      })

      return pending
    },
  })
}
