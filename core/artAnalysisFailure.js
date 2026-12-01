const localCodes=new Set(['ART_CONTENT_INVALID','OUTPUT_TRUNCATED','STREAM_MALFORMED',
 'MODEL_CONTENT_FILTER','ART_MODEL_FORMAT','PROMPT_ASSOCIATION_PENDING']);

export function artLocalFailure(cause,message=cause?.message||String(cause)){
 return Object.assign(Error(message,{cause}),{code:'ART_CONTENT_INVALID'});
}

export function artFailureScope(error,job){
 if(job?.cancelled||error?.code==='STOPPED'||error?.name==='AbortError')return 'stopped';
 if(error?.artCheckpointFailure||error?.retryable||error?.httpStatus)return 'blocking';
 return localCodes.has(error?.code)||error?.modelFailure&&error.temporary?'local':'blocking';
}

export function parseArtContentJson(raw,message){
 try{return JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));}
 catch(error){throw artLocalFailure(error,message);}
}
