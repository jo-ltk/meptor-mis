"use client"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export function TwoFactorVerifyForm(){
  const router=useRouter();const [code,setCode]=useState("");const [backup,setBackup]=useState(false);const [error,setError]=useState<string|null>(null);const [busy,setBusy]=useState(false)
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError(null)
    try {
      const result=backup?await authClient.twoFactor.verifyBackupCode({code,disableSession:false}):await authClient.twoFactor.verifyTotp({code,trustDevice:false})
      if(result.error){setError("That code was not accepted. Check it and try again.");return}
      let dest="/"
      try{dest=sessionStorage.getItem("mis.post-2fa.next")||"/";sessionStorage.removeItem("mis.post-2fa.next")}catch{}
      if(!dest.startsWith("/")||dest.startsWith("//")||dest.includes("\\")||/[\x00-\x1f\x7f]/.test(dest))dest="/"
      router.replace(dest);router.refresh()
    } catch {
      setError("That code was not accepted. Check it and try again.")
    } finally {
      setBusy(false)
    }
  }
  return <form onSubmit={submit} className="grid gap-4">{error&&<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}<label className="grid gap-2 text-sm">{backup?"Recovery code":"Authenticator code"}<Input autoComplete="one-time-code" inputMode="text" value={code} onChange={e=>setCode(e.target.value)} required maxLength={32}/></label><Button disabled={busy}>{busy?"Checking…":"Verify and sign in"}</Button><Button type="button" variant="link" onClick={()=>{setBackup(!backup);setCode("");setError(null)}}>{backup?"Use authenticator app":"Use a recovery code"}</Button></form>
}
