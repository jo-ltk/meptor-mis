import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { createCompany } from "@/lib/business-development/service"

export async function POST(request:Request){
  try{
    const body=await request.json() as Parameters<typeof createCompany>[0]
    const result=await createCompany(body)
    return NextResponse.json({company:result.company,possibleDuplicate:result.possibleDuplicate},{status:201,headers:{"Cache-Control":"no-store"}})
  }catch(error){return apiError(error)}
}
