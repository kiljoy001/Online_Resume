using System.Globalization;
using System.Text;
using DisVM;
using NinePSharp.Constants;
using NinePSharp.Fog.Kernel;

namespace OnlineResume.Client.Services;

public static class FogDisBridge
{
    public static DisNativeModule Create(DisVm vm, Process process, TextWriter output)
    {
        var bridge = new Bridge(vm, process, output);
        return new DisNativeModule("Sys")
            .Export("open", unchecked((int)0x8f477f99), (_, frame) => bridge.Open(frame))
            .Export("read", 0x7cfef557, (_, frame) => bridge.Read(frame))
            .Export("write", 0x7cfef557, (_, frame) => bridge.Write(frame))
            .Export("close", (_, frame) => bridge.Close(frame))
            .Export("sprint", 0x4c0624b6, (_, frame) => bridge.Sprint(frame))
            .Export("print", unchecked((int)0xac849033), (_, frame) => bridge.Print(frame))
            .Export("millisec", 0x616977e8, (_, frame) => bridge.Millisec(frame));
    }

    private sealed class Bridge(DisVm vm, Process process, TextWriter output)
    {
        public void Open(DisFrame frame)
        {
            string path = vm.ReadArgString(frame, 0) ?? "";
            int mode = vm.ReadArgWord(frame, 1);
            var task = process.OpenAsync(path, mode).AsTask();
            vm.BlockCurrentOn(task, () =>
            {
                try
                {
                    int fd = task.GetAwaiter().GetResult();
                    var handle = vm.Heap.NewFd(fd, (mode & 3) != 1, (mode & 3) != 0);
                    vm.SetReturnHandle(frame, handle.Handle);
                }
                catch (Exception)
                {
                    vm.SetReturnHandle(frame, -1);
                }
            });
        }

        public void Read(DisFrame frame)
        {
            if (vm.ReadArgRef(frame, 0) is not DisFd fd || vm.ReadArgRef(frame, 1) is not DisArray array)
            {
                vm.SetReturnWord(frame, -1);
                return;
            }

            int count = Math.Min(vm.ReadArgWord(frame, 2), array.Data.Length);
            var task = process.ReadAsync(fd.Fd, count).AsTask();
            vm.BlockCurrentOn(task, () =>
            {
                try
                {
                    var data = task.GetAwaiter().GetResult();
                    int n = Math.Min(data.Length, count);
                    data.Span[..n].CopyTo(array.Data);
                    vm.SetReturnWord(frame, n);
                }
                catch (Exception)
                {
                    vm.SetReturnWord(frame, -1);
                }
            });
        }

        public void Write(DisFrame frame)
        {
            if (vm.ReadArgRef(frame, 0) is not DisFd fd || vm.ReadArgRef(frame, 1) is not DisArray array)
            {
                vm.SetReturnWord(frame, -1);
                return;
            }

            int count = Math.Min(vm.ReadArgWord(frame, 2), array.Data.Length);
            var chunk = array.Data.AsSpan(0, count).ToArray();
            var task = process.WriteAsync(fd.Fd, chunk).AsTask();
            vm.BlockCurrentOn(task, () =>
            {
                try
                {
                    vm.SetReturnWord(frame, task.GetAwaiter().GetResult());
                }
                catch (Exception)
                {
                    vm.SetReturnWord(frame, -1);
                }
            });
        }

        public void Close(DisFrame frame)
        {
            if (vm.ReadArgRef(frame, 0) is DisFd fd)
            {
                var task = process.CloseAsync(fd.Fd).AsTask();
                vm.BlockCurrentOn(task, () => vm.SetReturnWord(frame, 0));
                return;
            }

            vm.SetReturnWord(frame, -1);
        }

        public void Sprint(DisFrame frame)
        {
            string format = vm.ReadArgString(frame, 0) ?? "";
            string result = format == "%d"
                ? vm.ReadArgWord(frame, 1).ToString(CultureInfo.InvariantCulture)
                : format;
            vm.SetReturnHandle(frame, vm.Heap.NewString(result).Handle);
        }

        public void Print(DisFrame frame)
        {
            string text = vm.ReadArgString(frame, 0) ?? "";
            output.Write(text);
            vm.SetReturnWord(frame, text.Length);
        }

        public void Millisec(DisFrame frame) => vm.SetReturnWord(frame, 0);
    }
}
