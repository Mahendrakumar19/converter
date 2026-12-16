import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProcessingStatusBadge } from '@/components/ProcessingStatusBadge';
import { VideoLibrary } from '@/components/VideoLibrary';
import { VideoUploader } from '@/components/VideoUploader';
import * as apiModule from '@/lib/api-client';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

describe('Phase 2 Frontend Media Ingestion UI', () => {
  it('validates unsupported file extension on upload form', () => {
    render(
      <VideoUploader
        token="jwt-token"
        projectId="proj-1"
        onUploadCompleted={vi.fn()}
      />,
    );

    const input = screen.getByTestId('video-file-input');
    const badFile = new File(['hello'], 'script.txt', { type: 'text/plain' });

    fireEvent.change(input, { target: { files: [badFile] } });

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Unsupported file type/i,
    );
  });

  it('tracks upload progress and completes upload flow', async () => {
    const initiateSpy = vi
      .spyOn(apiModule.apiClient, 'initiateVideoUpload')
      .mockResolvedValue({
        mediaAssetId: 'media-1',
        uploadUrl: 'http://localhost:9000/signed-put',
        objectKey: 'organizations/o/projects/p/originals/v.mp4',
        expiresIn: 900,
      });

    const uploadSpy = vi
      .spyOn(apiModule, 'uploadFileWithProgress')
      .mockImplementation((_url, _file, onProgress) => {
        onProgress(75);
        return {
          promise: Promise.resolve(),
          abort: vi.fn(),
        };
      });

    const completeSpy = vi
      .spyOn(apiModule.apiClient, 'completeVideoUpload')
      .mockResolvedValue({
        mediaAsset: {} as apiModule.MediaAssetItem,
        workflow: {} as apiModule.WorkflowItem,
      });

    const onCompleted = vi.fn();

    render(
      <VideoUploader
        token="jwt-token"
        projectId="proj-1"
        onUploadCompleted={onCompleted}
      />,
    );

    const input = screen.getByTestId('video-file-input');
    const mp4File = new File([new Uint8Array(1024)], 'demo.mp4', {
      type: 'video/mp4',
    });

    fireEvent.change(input, { target: { files: [mp4File] } });
    fireEvent.click(screen.getByRole('button', { name: /Upload & Process/i }));

    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledWith('media-1');
    });

    expect(initiateSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(completeSpy).toHaveBeenCalledWith('jwt-token', 'media-1');
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '75',
    );
  });

  it('renders API error message and retry button when upload fails', async () => {
    vi.spyOn(apiModule.apiClient, 'initiateVideoUpload').mockRejectedValue(
      new apiModule.ApiClientError(400, 'VALIDATION_ERROR', 'Project limit reached'),
    );

    render(
      <VideoUploader
        token="jwt-token"
        projectId="proj-1"
        onUploadCompleted={vi.fn()}
      />,
    );

    const input = screen.getByTestId('video-file-input');
    const mp4File = new File([new Uint8Array(512)], 'demo.mp4', {
      type: 'video/mp4',
    });

    fireEvent.change(input, { target: { files: [mp4File] } });
    fireEvent.click(screen.getByRole('button', { name: /Upload & Process/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Project limit reached',
      );
    });
    expect(
      screen.getByRole('button', { name: /Retry Upload/i }),
    ).toBeInTheDocument();
  });

  it('renders empty video library state', () => {
    render(
      <VideoLibrary
        videos={[]}
        loading={false}
        search=""
        statusFilter="ALL"
        onSearchChange={vi.fn()}
        onStatusFilterChange={vi.fn()}
        onDeleteVideo={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/No videos in this project yet/i),
    ).toBeInTheDocument();
  });

  it('renders processing status badge labels accurately', () => {
    const { rerender } = render(
      <ProcessingStatusBadge status="VALIDATING" />,
    );
    expect(screen.getByText(/Validating \(FFprobe\)/i)).toBeInTheDocument();

    rerender(<ProcessingStatusBadge status="EXTRACTING_AUDIO" />);
    expect(
      screen.getByText(/Extracting Audio \(FFmpeg\)/i),
    ).toBeInTheDocument();

    rerender(<ProcessingStatusBadge status="COMPLETED" />);
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });
});
