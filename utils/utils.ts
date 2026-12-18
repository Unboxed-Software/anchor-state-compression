import {
  ChangeLogEventV1,
  SPL_NOOP_PROGRAM_ID,
  deserializeApplicationDataEvent,
  deserializeChangeLogEventV1,
} from "@solana/spl-account-compression"
import { Connection, PublicKey } from "@solana/web3.js"
import { bs58 } from "@coral-xyz/anchor/dist/cjs/utils/bytes"
import { deserialize } from "borsh"
import { keccak256 } from "js-sha3"
import {
  TransactionResponse,
  VersionedTransactionResponse,
} from "@solana/web3.js"
import BN from "bn.js"

export type Note = {
  leafNode: Uint8Array
  owner: PublicKey
  note: string
}

export class NoteLog {
  leafNode: Uint8Array
  owner: PublicKey
  note: string

  constructor(properties: {
    leafNode: Uint8Array
    owner: Uint8Array
    note: string
  }) {
    this.leafNode = properties.leafNode
    this.owner = new PublicKey(properties.owner)
    this.note = properties.note
  }
}

// A map that describes the Note structure for Borsh deserialization
const NoteLogBorshSchema = new Map([
  [
    NoteLog,
    {
      kind: "struct",
      fields: [
        ["leafNode", [32]], // Uint8Array
        ["owner", [32]], // Pubkey
        ["note", "string"],
      ],
    },
  ],
])

export function getHash(note: string, owner: PublicKey) {
  const noteBuffer = Buffer.from(note)
  const publicKeyBuffer = Buffer.from(owner.toBytes())
  const concatenatedBuffer = Buffer.concat([noteBuffer, publicKeyBuffer])
  const concatenatedUint8Array = new Uint8Array(
    concatenatedBuffer.buffer,
    concatenatedBuffer.byteOffset,
    concatenatedBuffer.byteLength
  )
  return keccak256(concatenatedUint8Array)
}

export async function getNoteEvent(
  connection: Connection,
  txSignature: string
): Promise<ApplicationChangeLogEvent<Note>> {
  // Confirm the transaction, otherwise the getTransaction sometimes returns null
  const latestBlockHash = await connection.getLatestBlockhash()
  await connection.confirmTransaction({
    blockhash: latestBlockHash.blockhash,
    lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
    signature: txSignature,
  })

  // Get the transaction info using the tx signature
  const txInfo = await connection.getTransaction(txSignature, {
    maxSupportedTransactionVersion: 0,
  })

  const events = getAllChangeLogEventV1FromTransaction(txInfo)

  return events[0]

  // // Get the inner instructions related to the program instruction at index 0
  // // We only send one instruction in test transaction, so we can assume the first
  // const innerIx = txInfo!.meta?.innerInstructions?.[0]?.instructions

  // // Get the inner instructions that match the SPL_NOOP_PROGRAM_ID
  // const noopInnerIx = innerIx.filter(
  //   (instruction) =>
  //     txInfo?.transaction.message.staticAccountKeys[
  //       instruction.programIdIndex
  //     ].toBase58() === SPL_NOOP_PROGRAM_ID.toBase58()
  // )

  // let noteLog: NoteLog
  // for (let i = noopInnerIx.length - 1; i >= 0; i--) {
  //   try {
  //     // Try to decode and deserialize the instruction data
  //     const applicationDataEvent = deserializeApplicationDataEvent(
  //       Buffer.from(bs58.decode(noopInnerIx[i]?.data!))
  //     )

  //     // Get the application data
  //     const applicationData = applicationDataEvent.fields[0].applicationData

  //     // Deserialize the application data into NoteLog instance
  //     noteLog = deserialize(
  //       NoteLogBorshSchema,
  //       NoteLog,
  //       Buffer.from(applicationData)
  //     )

  //     if (noteLog !== undefined) {
  //       break
  //     }
  //   } catch (__) {}
  // }

  // return noteLog
}

interface ApplicationChangeLogEvent<T> extends ChangeLogEventV1 {
  applicationData: T
}

export function getAllChangeLogEventV1FromTransaction(
  txResponse: TransactionResponse | VersionedTransactionResponse,
  noopProgramId: PublicKey = SPL_NOOP_PROGRAM_ID
): ApplicationChangeLogEvent<Note>[] {
  // ensure a transaction response was provided
  if (!txResponse) throw Error("No txResponse provided")

  // flatten the array of all account keys (e.g. static, readonly, writable)
  const accountKeys = txResponse.transaction.message
    .getAccountKeys()
    .keySegments()
    .flat()

  let changeLogEvents: ApplicationChangeLogEvent<Note>[] = []

  // locate and parse noop instruction calls via cpi (aka inner instructions)
  txResponse!.meta?.innerInstructions?.forEach((compiledIx) => {
    compiledIx.instructions.forEach((innerIx) => {
      // only attempt to parse noop instructions
      if (
        noopProgramId.toBase58() !==
        accountKeys[innerIx.programIdIndex].toBase58()
      )
        return

      try {
        // try to deserialize the cpi data as a changelog event
        changeLogEvents.push({
          ...deserializeChangeLogEventV1(
            Buffer.from(bs58.decode(innerIx.data))
          ),
          applicationData: deserialize(
            NoteLogBorshSchema,
            NoteLog,
            Buffer.from(bs58.decode(innerIx.data))
          ),
        })
      } catch (__) {
        // this noop cpi is not a changelog event. do nothing with it.
      }
    })
  })

  return changeLogEvents
}
