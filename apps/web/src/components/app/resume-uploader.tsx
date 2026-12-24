'use client';
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUp } from 'lucide-react';
import { api, type Resume } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';

const MAX = 10 * 1024 * 1024;
const OK = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'];

export function ResumeUploader({ onUploaded, label = 'Upload resume' }: { onUploaded?: (r: Resume) => void; label?: string }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (f: File) => api.resumes.upload(f),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: keys.resumes });
      toast.success('Resume added.');
      onUploaded?.(r);
    },
    onError: (e) => setProblem(errorMessage(e)),
  });

  function pick(file: File | undefined) {
    setProblem(null);
    if (!file) return;
    if (!OK.includes(file.type) && !/\.(pdf|docx|txt)$/i.test(file.name)) return setProblem('Please choose a PDF, Word (.docx) or text file.');
    if (file.size > MAX) return setProblem('That file is over 10 MB. Try a smaller one.');
    upload.mutate(file);
  }

  return (
    <div>
      <input
        ref={ref}
        id="resume-file"
        type="file"
        className="hidden"
        tabIndex={-1}
        aria-label="Choose a resume file"
        accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Button onClick={() => ref.current?.click()} loading={upload.isPending}>
        <FileUp className="size-4" aria-hidden />
        {upload.isPending ? 'Reading your resume…' : label}
      </Button>
      <p className="mt-2 text-xs text-muted-foreground">PDF, Word or text, up to 10 MB.</p>
      {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
    </div>
  );
}
