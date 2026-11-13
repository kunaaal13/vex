import { useCallback, useRef } from "react"

import { type ActionMutationOptions, useActionMutation } from "./use-action-mutation"

/**
 * A user action whose input holds a credential. The input stays in a ref for the one call that
 * sends it and is never a mutation variable, so the mutation cache and devtools never hold it.
 * Call `submit(input)` from the form's `onSubmit`, with the values it was handed.
 */
export function useSecretMutation<TInput, TData = unknown>(
  options: Omit<ActionMutationOptions<TData, void>, "mutationFn" | "optimistic"> & {
    mutationFn: (input: TInput) => Promise<TData>
  },
) {
  const { mutationFn, ...rest } = options
  const pending = useRef<{ input: TInput } | null>(null)

  const mutation = useActionMutation<TData>({
    ...rest,
    gcTime: 0,
    mutationFn: () => {
      const held = pending.current

      pending.current = null

      if (!held) return Promise.reject(new Error("Nothing to send. Try again."))

      return mutationFn(held.input)
    },
  })

  const { mutateAsync } = mutation

  const submit = useCallback(
    (input: TInput) => {
      pending.current = { input }

      return mutateAsync()
    },
    [mutateAsync],
  )

  return { submit, isPending: mutation.isPending, reset: mutation.reset }
}
