import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useGetFilesQuery, useSaveFileMutation } from './services/filesApi';

const sampleTemplates = [
  { name: 'Conference Badge', file: '/templates/template1.svg' },
  { name: 'Profile Card', file: '/templates/template2.svg' },
  { name: 'Product Sticker', file: '/templates/template3.svg' },
  { name: 'Web Banner', file: '/templates/template4.svg' },
];

const templateFormSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  title: z.string().min(1, 'Title is required'),
  description: z.string().min(5, 'Description must be at least 5 characters'),
});

const initialFields = {
  name: 'Jane Doe',
  title: 'Creative Director',
  description: 'This is a placeholder description for your SVG template.',
};

function replacePlaceholders(svgText, fields) {
  return svgText
    .replace(/{{\s*name\s*}}/gi, fields.name)
    .replace(/{{\s*title\s*}}/gi, fields.title)
    .replace(/{{\s*description\s*}}/gi, fields.description);
}

function parseSvgSize(svg) {
  const widthMatch = svg.match(/\bwidth\s*=\s*"([0-9.]+)"/i);
  const heightMatch = svg.match(/\bheight\s*=\s*"([0-9.]+)"/i);
  if (widthMatch && heightMatch) {
    return { width: Number(widthMatch[1]), height: Number(heightMatch[1]) };
  }

  const viewBoxMatch = svg.match(/viewBox\s*=\s*"([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)"/i);
  if (viewBoxMatch) {
    return { width: Number(viewBoxMatch[3]), height: Number(viewBoxMatch[4]) };
  }

  return { width: 800, height: 600 };
}

function createSvgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function renderSvgToPng(previewSvg) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const { width, height } = parseSvgSize(previewSvg);
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Unable to get canvas context'));
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Could not convert SVG to PNG'));
          return;
        }
        const url = URL.createObjectURL(blob);
        const dataUrl = canvas.toDataURL('image/png');
        resolve({ blob, url, dataUrl });
      }, 'image/png');
    };

    image.onerror = () => {
      reject(new Error('Failed to render SVG to image'));
    };

    image.src = createSvgDataUrl(previewSvg);
  });
}

export default function App() {
  const [svgText, setSvgText] = useState('');
  const [loadedFileName, setLoadedFileName] = useState('template');
  const [error, setError] = useState('');
  const [backendError, setBackendError] = useState('');

  const {
    register,
    watch,
    formState: { errors, isValid },
  } = useForm({
    mode: 'onChange',
    resolver: zodResolver(templateFormSchema),
    defaultValues: initialFields,
  });

  const watchedFields = watch();
  const previewSvg = useMemo(
    () => (svgText ? replacePlaceholders(svgText, watchedFields) : ''),
    [svgText, watchedFields]
  );

  const { data: historyData } = useGetFilesQuery();
  const [saveFile, { isLoading: saving }] = useSaveFileMutation();

  const handleFileUpload = async (event) => {
    setError('');
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
      setError('Please upload a valid SVG file.');
      return;
    }

    const text = await file.text();
    if (!text.includes('<svg')) {
      setError('The uploaded file does not appear to be a valid SVG.');
      return;
    }

    setLoadedFileName(file.name.replace(/\.svg$/i, ''));
    setSvgText(text);
  };

  const handleSampleLoad = async (template) => {
    setError('');
    try {
      const response = await fetch(template.file);
      const text = await response.text();
      setLoadedFileName(template.name.replace(/\s+/g, '-').toLowerCase());
      setSvgText(text);
    } catch (err) {
      setError('Could not load the sample template.');
    }
  };

  const downloadPng = async () => {
    setBackendError('');
    setError('');

    if (!svgText) {
      setError('Upload a valid SVG first.');
      return;
    }

    if (!isValid) {
      setError('Please fix validation errors before downloading.');
      return;
    }

    try {
      const { url, dataUrl } = await renderSvgToPng(previewSvg);
      const fileName = `${loadedFileName || 'template'}-${Date.now()}.png`;
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      await saveFile({
        fileName,
        content: dataUrl.split(',')[1],
        isBase64: true,
        fileType: 'png',
      }).unwrap();
    } catch (err) {
      console.error(err);
      setBackendError('Could not save generated PNG to the backend.');
    }
  };

  const previewHtml = useMemo(
    () => previewSvg || '<div class="empty-preview">Upload an SVG to preview it here</div>',
    [previewSvg]
  );

  const history = historyData?.files || [];

  return (
    <div className="app-shell">
      <header>
        <div>
          <h1>SVG Template Editor</h1>
          <p>Upload an SVG with <code>{'{{name}}'}</code>, <code>{'{{title}}'}</code>, and <code>{'{{description}}'}</code> placeholders.</p>
        </div>
      </header>

      <main>
        <section className="upload-panel">
          <label className="file-label">
            Upload SVG
            <input type="file" accept="image/svg+xml" onChange={handleFileUpload} />
          </label>
          <div className="sample-list">
            <p>Or try a sample template:</p>
            {sampleTemplates.map((template) => (
              <button key={template.name} type="button" onClick={() => handleSampleLoad(template)}>
                {template.name}
              </button>
            ))}
          </div>
          {error && <div className="toast error">{error}</div>}
        </section>

        {svgText && (
          <section className="editor-grid">
            <div className="editor-panel">
              <div className="field-group">
                <label>Name</label>
                <input {...register('name')} />
                {errors.name && <span className="field-error">{errors.name.message}</span>}
              </div>
              <div className="field-group">
                <label>Title</label>
                <input {...register('title')} />
                {errors.title && <span className="field-error">{errors.title.message}</span>}
              </div>
              <div className="field-group">
                <label>Description</label>
                <textarea {...register('description')} rows={5} />
                {errors.description && <span className="field-error">{errors.description.message}</span>}
              </div>
              <div className="actions-row">
                <button type="button" onClick={downloadPng} disabled={saving}>
                  {saving ? 'Saving...' : 'Download PNG'}
                </button>
              </div>
              {backendError && <div className="toast error">{backendError}</div>}
            </div>

            <div className="preview-panel">
              <div className="preview-toolbar">
                <span>Live Preview</span>
              </div>
              <div className="preview-frame" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            </div>
          </section>
        )}

        <section className="history-panel">
          <h2>Generated Files</h2>
          {history.length === 0 ? (
            <p>No generated files yet. Download an SVG to add one.</p>
          ) : (
            <ul>
              {history.map((file) => (
                <li key={file.name}>
                  <span>{file.name}</span>
                  <small>{file.createdAt} · {file.size} bytes</small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
