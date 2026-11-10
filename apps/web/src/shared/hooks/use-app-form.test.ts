import { describe, expect, mock, test } from "bun:test"

import { FieldApi, FormApi } from "@tanstack/react-form"
import { z } from "zod"

// These contracts protect the lifecycle used by the app's Query-backed editors.
describe("form lifecycle", () => {
  test("schema errors block submission and valid values reach the mutation", async () => {
    const submit = mock(() => undefined)

    const form = new FormApi({
      defaultValues: { name: "" },
      validators: { onSubmit: z.object({ name: z.string().trim().min(1) }) },
      onSubmit: submit,
    })

    const unmount = form.mount()

    const field = new FieldApi({ form, name: "name" })

    const unmountField = field.mount()

    await form.handleSubmit()
    expect(submit).not.toHaveBeenCalled()
    field.handleChange("Scout")
    await form.handleSubmit()
    expect(submit).toHaveBeenCalledTimes(1)
    unmountField()
    unmount()
  })

  test("background snapshots do not replace a touched draft", () => {
    const form = new FormApi({ defaultValues: { body: "original" } })

    const unmount = form.mount()

    const field = new FieldApi({ form, name: "body" })

    const unmountField = field.mount()

    field.handleChange("draft")
    form.update({ ...form.options, defaultValues: { body: "broadcast" } })
    expect(form.state.values.body).toBe("draft")
    form.reset({ body: "broadcast" })
    expect(form.state.values.body).toBe("broadcast")
    expect(form.state.isDefaultValue).toBe(true)
    unmountField()
    unmount()
  })

  test("reverting a field clears unsaved comparison even though isDirty stays true", () => {
    const form = new FormApi({ defaultValues: { body: "original" } })

    const unmount = form.mount()

    form.setFieldValue("body", "changed")
    expect(form.state.isDefaultValue).toBe(false)
    form.setFieldValue("body", "original")
    expect(form.state.isDefaultValue).toBe(true)
    expect(form.state.isDirty).toBe(true)
    unmount()
  })

  test("failed saves retain input and end submitting state", async () => {
    const form = new FormApi({
      defaultValues: { body: "draft" },
      onSubmit: () => Promise.reject(new Error("offline")),
    })

    const unmount = form.mount()

    const failure = await form.handleSubmit().catch((error: unknown) => error)

    expect(failure).toEqual(new Error("offline"))
    expect(form.state.values.body).toBe("draft")
    expect(form.state.isSubmitting).toBe(false)
    expect(form.state.isSubmitSuccessful).toBe(false)
    unmount()
  })
})
