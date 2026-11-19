import "@radix-ui/themes/styles.css"
import "@workos-inc/widgets/styles.css"
import { UserSecurity, WorkOsWidgets } from "@workos-inc/widgets"
import { z } from "zod"

import { api, readJson } from "@/shared/api/api-client"

const SecurityToken = z.object({ token: z.string().min(1) })

async function securityToken(): Promise<string> {
  const result = await readJson(api.v1.account["security-token"].$post())

  return SecurityToken.parse(result).token
}

/** A fresh token is requested when the widget loads or refreshes. */
export default function SecurityWidget() {
  return (
    <WorkOsWidgets>
      <UserSecurity authToken={securityToken} />
    </WorkOsWidgets>
  )
}
