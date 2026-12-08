const photo=document.querySelector('#photo-file');
if(photo) photo.addEventListener('change',async()=>{
  const file=photo.files[0], submit=photo.form.querySelector('button[type=submit]');
  if(!file) return;
  submit.disabled=true;
  try {
    const bitmap=await createImageBitmap(file);
    const canvas=document.querySelector('.photo-picker canvas');
    canvas.width=canvas.height=144;
    const size=Math.min(bitmap.width,bitmap.height);
    canvas.getContext('2d').drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,144,144);
    bitmap.close();
    canvas.hidden=false;
    if(photo.form.elements.remove)photo.form.elements.remove.checked=false;
    photo.form.elements.avatar.value=canvas.toDataURL('image/jpeg',0.8);
    photo.setCustomValidity('');
  } catch {photo.setCustomValidity('Выберите изображение JPEG или PNG.');photo.reportValidity();}
  finally {submit.disabled=false;}
});
for(const eye of document.querySelectorAll('[data-eye]')){
  const field=eye.previousElementSibling;
  const hide=()=>{field.type='password'};
  eye.addEventListener('pointerdown',e=>{eye.setPointerCapture(e.pointerId);field.type='text'});
  for(const event of ['pointerup','pointercancel','lostpointercapture','blur','keyup']) eye.addEventListener(event,hide);
  eye.addEventListener('keydown',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();field.type='text'}});
}

document.querySelector('.photo-picker')?.addEventListener('click',()=>photo.click());
for(const button of document.querySelectorAll('[data-edit]')){
  button.addEventListener('click',()=>{
    const form=button.form, field=form.elements[button.dataset.edit];
    const line=button.closest('.outlined');
    line.classList.add('editing');
    line.querySelector('.profile-display').hidden=true;
    line.querySelector('.edit-state').hidden=false;
    button.hidden=true;
    field.hidden=false;
    field.readOnly=false;
    if(field.hasAttribute('data-date'))field.type='date';
    const actions=form.querySelector('[data-actions]');
    if(actions){
      actions.hidden=false;
      if(form.elements.repeat)form.elements.repeat.disabled=false;
      const eye=form.querySelector('[data-eye]');
      if(eye)eye.hidden=false;
    }
    field.focus();
  });
}
const forms=[...document.querySelectorAll('form[action="/account"]')];
const snapshot=form=>[...form.elements].filter(el=>el.name && el.type!=='file').map(el=>el.type==='checkbox'?el.checked:el.value);
const originals=new Map(forms.map(form=>[form,JSON.stringify(snapshot(form))]));
const dirty=form=>JSON.stringify(snapshot(form))!==originals.get(form);
function warn(event){
  if(forms.some(dirty)){event.preventDefault();event.returnValue='';}
}
window.addEventListener('beforeunload',warn);
document.addEventListener('submit',event=>{
  const form=event.target;
  if(!forms.includes(form))return;
  if(form.elements.action.value==='personal'){
    const missing=['first_name','last_name'].map(key=>form.elements[key]).find(el=>!el.value.trim());
    if(missing){
      event.preventDefault();if(missing.hidden)form.querySelector('[data-edit="'+missing.name+'"]').click();missing.focus();missing.reportValidity();return;
    }
  }
  if(forms.some(other=>other!==form && dirty(other)) && !confirm('Изменения в другом разделе не сохранятся. Продолжить?')){
    event.preventDefault();return;
  }
  window.removeEventListener('beforeunload',warn);
});
window.addEventListener('pageshow',()=>window.addEventListener('beforeunload',warn));
