import { PDFDocument } from "../../vendor/pdf-lib.esm.min.js";
async function decode(file){
  const url=URL.createObjectURL(file);
  try{
    const img=new Image();img.src=url;await img.decode();
    const ratio=Math.min(1,4096/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
    const ctx=canvas.getContext("2d");if(!ctx)throw Error("No se pudo procesar la imagen");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.95));
    canvas.width=canvas.height=1;if(!blob)throw Error("No se pudo convertir la imagen");
    return new Uint8Array(await blob.arrayBuffer());
  }finally{URL.revokeObjectURL(url);}
}
export async function imagesToPdf({files,size="a4",orientation="auto",margin=0},progress){
  const pdf=await PDFDocument.create();
  for(const [i,file] of files.entries()){
    progress?.(i/files.length,file.name);
    try{
      // Preserve original JPEG/PNG where possible; decode other formats locally.
      let image;
      if(/\.png$/i.test(file.name))image=await pdf.embedPng(await file.arrayBuffer());
      else if(/\.jpe?g$/i.test(file.name))image=await pdf.embedJpg(await decode(file));
      else image=await pdf.embedJpg(await decode(file));
      let w,h;
      if(size==="image"){const factor=Math.min(1,1440/Math.max(image.width,image.height));w=Math.max(1,image.width*factor)+2*margin;h=Math.max(1,image.height*factor)+2*margin;}
      else{[w,h]=size==="letter"?[612,792]:[595.28,841.89];if(orientation==="landscape"||(orientation==="auto"&&image.width>image.height))[w,h]=[h,w];}
      const page=pdf.addPage([w,h]),scale=Math.min((w-2*margin)/image.width,(h-2*margin)/image.height);
      const iw=image.width*scale,ih=image.height*scale;
      page.drawImage(image,{x:(w-iw)/2,y:(h-ih)/2,width:iw,height:ih});
    }catch(e){throw Error(file.name+": "+e.message);}
  }
  if(!pdf.getPageCount())throw Error("Agrega al menos una imagen.");
  progress?.(1,"Guardando PDF");
  return pdf.save();
}
